package org.gbe.reader.fixture;

import android.content.Context;
import android.net.ConnectivityManager;
import android.net.NetworkCapabilities;
import android.os.Handler;
import android.os.Looper;
import android.util.Base64;
import androidx.lifecycle.Lifecycle;
import com.android.billingclient.api.AcknowledgePurchaseParams;
import com.android.billingclient.api.BillingClient;
import com.android.billingclient.api.BillingClientStateListener;
import com.android.billingclient.api.BillingFlowParams;
import com.android.billingclient.api.BillingResult;
import com.android.billingclient.api.PendingPurchasesParams;
import com.android.billingclient.api.ProductDetails;
import com.android.billingclient.api.Purchase;
import com.android.billingclient.api.QueryProductDetailsParams;
import com.android.billingclient.api.QueryPurchasesParams;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.KeyFactory;
import java.security.PublicKey;
import java.security.Signature;
import java.security.spec.X509EncodedKeySpec;
import java.util.Collections;
import java.util.List;

@CapacitorPlugin(name = "GbeStore")
public final class GbeStorePlugin extends Plugin {
    private static final String PRODUCT = BuildConfig.GBE_STORE_PRODUCT;
    private static final long QUERY_TIMEOUT_MS = 30_000;
    private static final long CHECKOUT_TIMEOUT_MS = 600_000;
    private final Handler main = new Handler(Looper.getMainLooper());
    private Request active;
    private volatile boolean destroyed;

    private enum Action { PRICE, BUY, OWNERSHIP }

    @PluginMethod
    public void getProduct(PluginCall call) {
        start(call, Action.PRICE);
    }

    @PluginMethod
    public void purchase(PluginCall call) {
        start(call, Action.BUY);
    }

    @PluginMethod
    public void current(PluginCall call) {
        start(call, Action.OWNERSHIP);
    }

    @PluginMethod
    public void restore(PluginCall call) {
        start(call, Action.OWNERSHIP);
    }

    private void start(PluginCall call, Action action) {
        main.post(() -> {
            if (destroyed || PRODUCT.isEmpty() || !PRODUCT.equals(call.getString("productId"))) {
                call.reject("store-unavailable");
                return;
            }
            if (active != null) {
                call.reject("store-busy");
                return;
            }
            Request request = new Request(call, action);
            active = request;
            request.dispatch(request::connect);
        });
    }

    @Override
    protected void handleOnDestroy() {
        destroyed = true;
        main.post(() -> {
            if (active != null) active.fail();
        });
        super.handleOnDestroy();
    }

    private boolean online() {
        ConnectivityManager manager = (ConnectivityManager) getContext().getSystemService(Context.CONNECTIVITY_SERVICE);
        if (manager == null) return false;
        NetworkCapabilities network = manager.getNetworkCapabilities(manager.getActiveNetwork());
        return network != null
            && network.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
            && network.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED);
    }

    private static boolean ok(BillingResult result) {
        return result.getResponseCode() == BillingClient.BillingResponseCode.OK;
    }

    private final class Request implements BillingClientStateListener {
        private final PluginCall call;
        private final Action action;
        private final Runnable timeout = this::fail;
        private BillingClient client;
        private PublicKey key;
        private boolean checkout;

        Request(PluginCall call, Action action) {
            this.call = call;
            this.action = action;
        }

        private void dispatch(Runnable task) {
            main.post(() -> {
                if (active != this || destroyed) return;
                try {
                    task.run();
                } catch (RuntimeException error) {
                    fail();
                }
            });
        }

        private void deadline(long duration) {
            main.removeCallbacks(timeout);
            main.postDelayed(timeout, duration);
        }

        private void connect() {
            deadline(QUERY_TIMEOUT_MS);
            try {
                byte[] encoded = Base64.decode(BuildConfig.GBE_PLAY_PUBLIC_KEY, Base64.DEFAULT);
                key = KeyFactory.getInstance("RSA").generatePublic(new X509EncodedKeySpec(encoded));
            } catch (GeneralSecurityException | IllegalArgumentException error) {
                fail();
                return;
            }
            client = BillingClient.newBuilder(getContext().getApplicationContext())
                .setListener((result, purchases) -> dispatch(() -> {
                    if (checkout) checkoutResult(result, purchases);
                }))
                .enablePendingPurchases(PendingPurchasesParams.newBuilder().enableOneTimeProducts().build())
                .build();
            client.startConnection(this);
        }

        @Override
        public void onBillingSetupFinished(BillingResult result) {
            dispatch(() -> {
                if (!ok(result)) fail();
                else if (action == Action.OWNERSHIP) queryOwnership();
                else queryProduct();
            });
        }

        @Override
        public void onBillingServiceDisconnected() {
            dispatch(this::fail);
        }

        private void queryProduct() {
            QueryProductDetailsParams.Product product = QueryProductDetailsParams.Product.newBuilder()
                .setProductType(BillingClient.ProductType.INAPP)
                .setProductId(PRODUCT)
                .build();
            QueryProductDetailsParams params = QueryProductDetailsParams.newBuilder()
                .setProductList(Collections.singletonList(product))
                .build();
            client.queryProductDetailsAsync(params, (result, response) -> dispatch(() -> {
                if (!ok(result) || response.getProductDetailsList().size() != 1) {
                    fail();
                    return;
                }
                ProductDetails details = response.getProductDetailsList().get(0);
                if (!PRODUCT.equals(details.getProductId()) || !BillingClient.ProductType.INAPP.equals(details.getProductType())) {
                    fail();
                    return;
                }
                List<ProductDetails.OneTimePurchaseOfferDetails> offers = details.getOneTimePurchaseOfferDetailsList();
                if (offers != null && offers.size() > 1) {
                    fail();
                    return;
                }
                ProductDetails.OneTimePurchaseOfferDetails offer = offers == null || offers.isEmpty()
                    ? details.getOneTimePurchaseOfferDetails() : offers.get(0);
                if (offer == null || offer.getRentalDetails() != null || offer.getPreorderDetails() != null
                    || offer.getFormattedPrice().isEmpty()) {
                    fail();
                    return;
                }
                if (action == Action.BUY) {
                    launch(details, offer.getOfferToken());
                } else {
                    JSObject responseData = new JSObject();
                    responseData.put("productId", PRODUCT);
                    responseData.put("displayPrice", offer.getFormattedPrice());
                    finish(responseData);
                }
            }));
        }

        private void launch(ProductDetails details, String offerToken) {
            if (getActivity() == null || getActivity().isFinishing() || getActivity().isDestroyed()
                || !getActivity().getLifecycle().getCurrentState().isAtLeast(Lifecycle.State.RESUMED)) {
                fail();
                return;
            }
            BillingFlowParams.ProductDetailsParams.Builder item = BillingFlowParams.ProductDetailsParams.newBuilder()
                .setProductDetails(details);
            if (offerToken != null && !offerToken.isEmpty()) item.setOfferToken(offerToken);
            BillingFlowParams flow = BillingFlowParams.newBuilder()
                .setProductDetailsParamsList(Collections.singletonList(item.build()))
                .build();
            deadline(CHECKOUT_TIMEOUT_MS);
            checkout = true;
            BillingResult result = client.launchBillingFlow(getActivity(), flow);
            if (!ok(result)) checkoutResult(result, null);
        }

        private void checkoutResult(BillingResult result, List<Purchase> purchases) {
            checkout = false;
            deadline(QUERY_TIMEOUT_MS);
            int code = result.getResponseCode();
            if (code == BillingClient.BillingResponseCode.USER_CANCELED) status("cancelled");
            else if (code == BillingClient.BillingResponseCode.ITEM_ALREADY_OWNED) queryOwnership();
            else if (ok(result) && purchases != null) inspect(purchases);
            else fail();
        }

        private void queryOwnership() {
            QueryPurchasesParams params = QueryPurchasesParams.newBuilder()
                .setProductType(BillingClient.ProductType.INAPP)
                .build();
            client.queryPurchasesAsync(params, (result, purchases) -> dispatch(() -> {
                if (ok(result) && purchases != null) inspect(purchases);
                else fail();
            }));
        }

        private void inspect(List<Purchase> purchases) {
            Purchase match = null;
            for (Purchase purchase : purchases) {
                List<Purchase.Product> items = purchase.getProductsList();
                if (items.isEmpty()) {
                    fail();
                    return;
                }
                for (Purchase.Product item : items) {
                    if (!PRODUCT.equals(item.getProductId())) continue;
                    if (match != null || items.size() != 1 || item.getQuantity() != 1 || !verified(purchase)) {
                        fail();
                        return;
                    }
                    match = purchase;
                }
            }
            if (match == null) {
                if (action == Action.OWNERSHIP && online()) status("unowned");
                else fail();
            } else if (match.getPurchaseState() == Purchase.PurchaseState.PENDING) {
                status("pending");
            } else if (match.getPurchaseState() != Purchase.PurchaseState.PURCHASED) {
                fail();
            } else if (match.isAcknowledged()) {
                status("owned");
            } else {
                AcknowledgePurchaseParams params = AcknowledgePurchaseParams.newBuilder()
                    .setPurchaseToken(match.getPurchaseToken())
                    .build();
                client.acknowledgePurchase(params, result -> dispatch(() -> {
                    if (ok(result)) status("owned");
                    else fail();
                }));
            }
        }

        private boolean verified(Purchase purchase) {
            if (!getContext().getPackageName().equals(purchase.getPackageName())
                || purchase.getPurchaseToken().isEmpty()) return false;
            try {
                Signature verifier = Signature.getInstance("SHA1withRSA");
                verifier.initVerify(key);
                verifier.update(purchase.getOriginalJson().getBytes(StandardCharsets.UTF_8));
                return verifier.verify(Base64.decode(purchase.getSignature(), Base64.DEFAULT));
            } catch (GeneralSecurityException | IllegalArgumentException error) {
                return false;
            }
        }

        private void status(String status) {
            JSObject response = new JSObject();
            response.put("productId", PRODUCT);
            response.put("status", status);
            response.put("verified", true);
            finish(response);
        }

        private void fail() {
            finish(null);
        }

        private void finish(JSObject response) {
            if (active != this) return;
            active = null;
            main.removeCallbacks(timeout);
            try {
                if (client != null) client.endConnection();
            } finally {
                if (response == null || destroyed) call.reject("store-unavailable");
                else call.resolve(response);
            }
        }
    }
}
