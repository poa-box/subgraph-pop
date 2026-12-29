// Each router has its own binding history. The replacement imports active bindings by
// emitting AuthorityBound during construction, before the protocol readers switch.
// The authority tracks the newest binding and the time the org first cut over to it.

import { BigInt, Bytes, dataSource, ethereum } from "@graphprotocol/graph-ts";
import {
  RouterInitialized as RouterInitializedEvent,
  PaymasterHubSet as PaymasterHubSetEvent,
  AuthorityBound as AuthorityBoundEvent,
  AuthorityUnbound as AuthorityUnboundEvent
} from "../generated/AuthorityRouter/AuthorityRouter";
import {
  AuthorityRouterContract,
  RouterBinding,
  MembershipAuthorityContract,
  Organization
} from "../generated/schema";

function getOrCreateRouter(address: Bytes, event: ethereum.Event): AuthorityRouterContract {
  let router = AuthorityRouterContract.load(address);
  if (router != null) {
    return router;
  }
  router = new AuthorityRouterContract(address);
  router.bindingCount = 0;
  router.createdAt = event.block.timestamp;
  router.createdAtBlock = event.block.number;
  router.lastUpdatedAt = event.block.timestamp;
  router.save();
  return router;
}

function bindingId(router: Bytes, topHatDomain: BigInt): string {
  return router.toHexString() + "-" + topHatDomain.toString();
}

/**
 * RouterInitialized — the singleton's own initialize(); `PaymasterHubSet` is mirrored from the same
 * call (the contract emits the setter's event inside initialize precisely so indexers read config
 * from logs), so the deploy-time snapshot needs no eth_call.
 */
export function handleRouterInitialized(event: RouterInitializedEvent): void {
  let router = getOrCreateRouter(event.address, event);
  router.hats = event.params.hats;
  router.orgRegistry = event.params.orgRegistry;
  router.admin = event.params.admin;
  router.lastUpdatedAt = event.block.timestamp;
  router.save();
}

export function handleRouterPaymasterHubSet(event: PaymasterHubSetEvent): void {
  let router = getOrCreateRouter(event.address, event);
  router.paymasterHub = event.params.paymasterHub;
  router.lastUpdatedAt = event.block.timestamp;
  router.save();
}

// Only the legacy source declares a successor. Keep indexing its own rows after
// replacement, but never let a retired router change the shared membership state.
function isSuperseded(): boolean {
  let successor = dataSource.context().get("successor");
  return successor != null && AuthorityRouterContract.load(successor.toBytes()) != null;
}

function continuesBinding(priorId: string | null, event: AuthorityBoundEvent): boolean {
  if (priorId === null) return false;
  let prior = RouterBinding.load(priorId);
  return prior != null && prior.isBound && prior.authority.equals(event.params.authority)
    && prior.orgIdHash.equals(event.params.orgId) && prior.topHatDomain.equals(event.params.topHatDomain);
}

export function handleAuthorityBound(event: AuthorityBoundEvent): void {
  let router = getOrCreateRouter(event.address, event);
  let id = bindingId(event.address, event.params.topHatDomain);

  let binding = RouterBinding.load(id);
  let isNew = binding == null;
  if (binding == null) {
    binding = new RouterBinding(id);
    binding.router = router.id;
    binding.topHatDomain = event.params.topHatDomain;
  }
  binding.orgIdHash = event.params.orgId;
  let org = Organization.load(event.params.orgId);
  if (org != null) {
    binding.organization = org.id;
  }
  binding.authority = event.params.authority;
  binding.isBound = true;
  binding.boundAt = event.block.timestamp;
  binding.boundAtBlock = event.block.number;
  binding.unboundAt = null;
  binding.transactionHash = event.transaction.hash;

  let authority = MembershipAuthorityContract.load(event.params.authority);
  if (authority != null) {
    binding.authorityContract = authority.id;
    if (!isSuperseded()) {
      if (!authority.isRouterBound || authority.cutoverAt === null ||
          !continuesBinding(authority.routerBinding, event)) {
        authority.cutoverAt = event.block.timestamp;
      }
      authority.routerBinding = binding.id;
      authority.isRouterBound = true;
      authority.lastUpdatedAt = event.block.timestamp;
      authority.save();
    }
  }
  binding.save();

  if (isNew) {
    router.bindingCount = router.bindingCount + 1;
  }
  router.lastUpdatedAt = event.block.timestamp;
  router.save();
}

/** AuthorityUnbound — the rollback path: adopted ids fall back to passthrough to real Hats. */
export function handleAuthorityUnbound(event: AuthorityUnboundEvent): void {
  let router = getOrCreateRouter(event.address, event);
  let id = bindingId(event.address, event.params.topHatDomain);
  let binding = RouterBinding.load(id);
  if (binding != null) {
    binding.isBound = false;
    binding.unboundAt = event.block.timestamp;
    binding.transactionHash = event.transaction.hash;
    binding.save();
  }

  let authority = MembershipAuthorityContract.load(event.params.authority);
  if (authority != null && authority.routerBinding == id && !isSuperseded()) {
    authority.isRouterBound = false;
    authority.lastUpdatedAt = event.block.timestamp;
    authority.save();
  }
  router.lastUpdatedAt = event.block.timestamp;
  router.save();
}
