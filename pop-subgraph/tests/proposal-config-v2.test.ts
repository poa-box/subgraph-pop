import { assert, describe, test, clearStore, afterEach, newMockEvent } from "matchstick-as/assembly/index";
import { Address, BigInt, Bytes, ethereum } from "@graphprotocol/graph-ts";
import { ProposalConfigV2 as HVConfig } from "../generated/templates/HybridVoting/HybridVoting";
import { ProposalConfigV2 as DDVConfig } from "../generated/templates/DirectDemocracyVoting/DirectDemocracyVoting";
import { Proposal, DDVProposal } from "../generated/schema";
import { handleProposalConfigV2 as handleHV } from "../src/hybrid-voting";
import { handleProposalConfigV2 as handleDDV } from "../src/direct-democracy-voting";

const GOVERNOR = Address.fromString("0x0000000000000000000000000000000000000123");
const OTHER_GOVERNOR = Address.fromString("0x0000000000000000000000000000000000000124");
const ID = BigInt.fromI32(2);
const ZERO_HASH = Bytes.fromHexString("0x0000000000000000000000000000000000000000000000000000000000000000");

function event(quorum: BigInt, equalWeight: bool): ethereum.Event {
  let e = newMockEvent();
  e.address = GOVERNOR;
  e.parameters = [
    new ethereum.EventParam("id", ethereum.Value.fromUnsignedBigInt(ID)),
    new ethereum.EventParam("quorumOverride", ethereum.Value.fromUnsignedBigInt(quorum)),
    new ethereum.EventParam("equalWeight", ethereum.Value.fromBoolean(equalWeight))
  ];
  return e;
}
function pid(address: Address): string { return address.toHexString() + "-" + ID.toString(); }
function hybrid(address: Address, creation: Bytes): void {
  let p = new Proposal(pid(address));
  p.proposalId = ID;
  p.hybridVoting = address;
  p.creator = GOVERNOR;
  p.proposer = GOVERNOR;
  p.classesVersion = BigInt.zero();
  p.title = "Fixture";
  p.descriptionHash = ZERO_HASH;
  p.numOptions = 2;
  p.startTimestamp = BigInt.fromI32(1);
  p.endTimestamp = BigInt.fromI32(10);
  p.isHatRestricted = true;
  p.status = "Active";
  p.wasExecuted = false;
  p.executionFailed = false;
  p.createdAtBlock = BigInt.fromI32(1);
  p.transactionHash = creation;
  p.save();
}
function direct(address: Address, creation: Bytes): void {
  let p = new DDVProposal(pid(address));
  p.proposalId = ID;
  p.directDemocracyVoting = address;
  p.proposer = GOVERNOR;
  p.title = "Fixture";
  p.descriptionHash = ZERO_HASH;
  p.numOptions = 2;
  p.startTimestamp = BigInt.fromI32(1);
  p.endTimestamp = BigInt.fromI32(10);
  p.isHatRestricted = true;
  p.status = "Active";
  p.executionFailed = false;
  p.createdAtBlock = BigInt.fromI32(1);
  p.transactionHash = creation;
  p.save();
}

describe("ProposalConfigV2 indexing", () => {
  afterEach(() => { clearStore(); });

  test("hybrid stores raw uint32 maximum and true with exact governor scope", () => {
    let e = event(BigInt.fromString("4294967295"), true);
    hybrid(GOVERNOR, e.transaction.hash);
    hybrid(OTHER_GOVERNOR, e.transaction.hash);
    handleHV(changetype<HVConfig>(e));
    assert.fieldEquals("Proposal", pid(GOVERNOR), "quorumOverride", "4294967295");
    assert.fieldEquals("Proposal", pid(GOVERNOR), "equalWeight", "true");
    let other = Proposal.load(pid(OTHER_GOVERNOR))!;
    assert.assertTrue(other.get("quorumOverride") == null);
    assert.assertTrue(other.get("equalWeight") == null);
  });

  test("hybrid stores explicit zero/false, not null", () => {
    let e = event(BigInt.zero(), false);
    hybrid(GOVERNOR, e.transaction.hash);
    handleHV(changetype<HVConfig>(e));
    assert.fieldEquals("Proposal", pid(GOVERNOR), "quorumOverride", "0");
    assert.fieldEquals("Proposal", pid(GOVERNOR), "equalWeight", "false");
  });

  test("direct stores raw uint32 and explicit false; does not populate hybrid", () => {
    let e = event(BigInt.fromString("4294967295"), false);
    hybrid(GOVERNOR, e.transaction.hash);
    direct(GOVERNOR, e.transaction.hash);
    handleDDV(changetype<DDVConfig>(e));
    assert.fieldEquals("DDVProposal", pid(GOVERNOR), "quorumOverride", "4294967295");
    assert.fieldEquals("DDVProposal", pid(GOVERNOR), "equalWeight", "false");
    assert.assertTrue(Proposal.load(pid(GOVERNOR))!.get("quorumOverride") == null);
  });

  test("direct explicitly stores zero/false", () => {
    let e = event(BigInt.zero(), false);
    direct(GOVERNOR, e.transaction.hash);
    handleDDV(changetype<DDVConfig>(e));
    assert.fieldEquals("DDVProposal", pid(GOVERNOR), "quorumOverride", "0");
    assert.fieldEquals("DDVProposal", pid(GOVERNOR), "equalWeight", "false");
  });

  test("missing creation is ignored without inventing a proposal", () => {
    let e = event(BigInt.fromI32(2), true);
    handleHV(changetype<HVConfig>(e));
    handleDDV(changetype<DDVConfig>(e));
    assert.entityCount("Proposal", 0);
    assert.entityCount("DDVProposal", 0);
  });

  test("mismatched creation transaction preserves unknown legacy values", () => {
    let e = event(BigInt.fromI32(2), true);
    let staleCreation = Bytes.fromHexString("0x1234");
    hybrid(GOVERNOR, staleCreation);
    direct(GOVERNOR, staleCreation);
    handleHV(changetype<HVConfig>(e));
    handleDDV(changetype<DDVConfig>(e));
    assert.assertTrue(Proposal.load(pid(GOVERNOR))!.get("quorumOverride") == null);
    assert.assertTrue(Proposal.load(pid(GOVERNOR))!.get("equalWeight") == null);
    assert.assertTrue(DDVProposal.load(pid(GOVERNOR))!.get("quorumOverride") == null);
    assert.assertTrue(DDVProposal.load(pid(GOVERNOR))!.get("equalWeight") == null);
  });
});
