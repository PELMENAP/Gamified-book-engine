import StoreKit
import Capacitor

@objc(GbeStorePlugin)
public final class GbeStorePlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "GbeStorePlugin"
    public let jsName = "GbeStore"
    public let pluginMethods = [
        CAPPluginMethod(name: "getProduct", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "purchase", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "current", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "restore", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "finish", returnType: CAPPluginReturnPromise)
    ]

    private enum Request {
        case getProduct, purchase, current, restore, finish
    }

    private enum Failure: Error {
        case unavailable
        case unverified
    }

    private var updates: Task<Void, Never>?
    private var redelivery: Task<Void, Never>?
    @MainActor private var awaitingDelivery: UInt64?
    @MainActor private var busy = false
    @MainActor private var refreshNeeded = false

    public override func load() {
        updates = Task { @MainActor [weak self] in
            for await result in StoreKit.Transaction.updates {
                guard !Task.isCancelled, let self else { return }
                self.changed(result)
            }
        }
        redelivery = Task { @MainActor [weak self] in
            for await result in StoreKit.Transaction.unfinished {
                guard !Task.isCancelled, let self else { return }
                self.changed(result)
            }
        }
    }

    deinit {
        updates?.cancel()
        redelivery?.cancel()
    }

    @MainActor private func changed(_ result: VerificationResult<StoreKit.Transaction>) {
        guard case .verified(let transaction) = result,
              transaction.productID == gbeStoreProduct,
              transaction.productType == .nonConsumable else { return }
        if transaction.revocationDate != nil && awaitingDelivery == transaction.id {
            awaitingDelivery = nil
        }
        refreshNeeded = true
        notifyIfReady()
    }

    @MainActor private func notifyIfReady() {
        guard refreshNeeded, !busy else { return }
        refreshNeeded = false
        notifyListeners("entitlementChanged", data: ["productId": gbeStoreProduct], retainUntilConsumed: true)
    }

    @objc public func getProduct(_ call: CAPPluginCall) {
        run(call, .getProduct)
    }

    @objc public func purchase(_ call: CAPPluginCall) {
        run(call, .purchase)
    }

    @objc public func current(_ call: CAPPluginCall) {
        run(call, .current)
    }

    @objc public func restore(_ call: CAPPluginCall) {
        run(call, .restore)
    }

    @objc public func finish(_ call: CAPPluginCall) {
        run(call, .finish)
    }

    private func run(_ call: CAPPluginCall, _ request: Request) {
        guard !gbeStoreProduct.isEmpty, call.getString("productId") == gbeStoreProduct else {
            call.reject("invalid-product")
            return
        }
        Task { @MainActor in
            let exclusive = request != .getProduct
            if exclusive {
                guard !self.busy else {
                    call.reject("store-busy")
                    return
                }
                self.busy = true
            }
            defer {
                if exclusive {
                    self.busy = false
                    self.notifyIfReady()
                }
            }
            do {
                switch request {
                case .getProduct:
                    let product = try await self.product()
                    call.resolve(["productId": product.id, "displayPrice": product.displayPrice])
                case .purchase:
                    call.resolve(try await self.buy())
                case .current:
                    call.resolve(try await self.entitlement(synced: false))
                case .restore:
                    try await AppStore.sync()
                    call.resolve(try await self.entitlement(synced: true))
                case .finish:
                    try await self.confirmDelivery()
                    call.resolve()
                }
            } catch StoreKitError.userCancelled where request == .restore || request == .purchase {
                call.resolve(self.status("cancelled"))
            } catch Failure.unverified {
                call.reject("store-unverified")
            } catch {
                call.reject("store-unavailable")
            }
        }
    }

    @MainActor private func product() async throws -> Product {
        let products = try await Product.products(for: [gbeStoreProduct])
        guard let product = products.first(where: { $0.id == gbeStoreProduct }),
              product.type == .nonConsumable else { throw Failure.unavailable }
        return product
    }

    @MainActor private func status(_ value: String, verified: Bool = true) -> JSObject {
        ["productId": gbeStoreProduct, "status": value, "verified": verified]
    }

    @MainActor private func verified(_ result: VerificationResult<StoreKit.Transaction>) throws -> StoreKit.Transaction {
        guard case .verified(let transaction) = result,
              transaction.productID == gbeStoreProduct,
              transaction.productType == .nonConsumable else { throw Failure.unverified }
        return transaction
    }

    @MainActor private func access(_ result: VerificationResult<StoreKit.Transaction>) throws -> JSObject {
        let transaction = try verified(result)
        if transaction.revocationDate != nil {
            awaitingDelivery = nil
            return status("revoked")
        }
        awaitingDelivery = transaction.id
        return status("owned")
    }

    @MainActor private func buy() async throws -> JSObject {
        guard AppStore.canMakePayments else { throw Failure.unavailable }
        let item = try await product()
        switch try await item.purchase() {
        case .success(let result):
            return try access(result)
        case .pending:
            return status("pending")
        case .userCancelled:
            return status("cancelled")
        @unknown default:
            throw Failure.unavailable
        }
    }

    @MainActor private func entitlement(synced: Bool) async throws -> JSObject {
        for await result in StoreKit.Transaction.currentEntitlements {
            switch result {
            case .verified(let transaction) where transaction.productID == gbeStoreProduct:
                return try access(result)
            case .unverified(let transaction, _) where transaction.productID == gbeStoreProduct:
                throw Failure.unverified
            default:
                continue
            }
        }
        if let latest = await StoreKit.Transaction.latest(for: gbeStoreProduct) {
            let transaction = try verified(latest)
            guard transaction.revocationDate != nil else { throw Failure.unavailable }
            awaitingDelivery = nil
            return status("revoked")
        }
        if synced { awaitingDelivery = nil }
        return status("unowned", verified: synced)
    }

    @MainActor private func confirmDelivery() async throws {
        guard let id = awaitingDelivery else { return }
        for await result in StoreKit.Transaction.unfinished {
            if case .unverified(let candidate, _) = result, candidate.id == id {
                throw Failure.unverified
            }
            guard case .verified(let candidate) = result, candidate.id == id else { continue }
            let transaction = try verified(result)
            guard transaction.revocationDate == nil, awaitingDelivery == id else { throw Failure.unavailable }
            await transaction.finish()
            break
        }
        awaitingDelivery = nil
    }
}
