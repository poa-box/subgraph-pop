import { assert, describe, test, clearStore, afterEach, newMockEvent } from "matchstick-as/assembly/index";
import { Address, BigInt, Bytes, ethereum } from "@graphprotocol/graph-ts";
import { ProposalExecutionFailed as HVFailed, ProposalExecuted, Winner as HVWinner } from "../generated/templates/HybridVoting/HybridVoting";
import { ProposalExecutionFailed as DDVFailed, Winner as DDVWinner } from "../generated/templates/DirectDemocracyVoting/DirectDemocracyVoting";
import { Proposal, DDVProposal, Organization, ExecutorContract, BatchExecution } from "../generated/schema";
import { handleProposalExecutionFailed as hvFailed, handleProposalExecuted, handleWinner as hvWinner } from "../src/hybrid-voting";
import { handleProposalExecutionFailed as ddvFailed, handleWinner as ddvWinner } from "../src/direct-democracy-voting";
import { handleBatchExecuted, handleCallerSet } from "../src/executor";
import { createBatchExecutedEvent, createCallerSetEvent } from "./executor-utils";

const HYBRID = Address.fromString("0x0000000000000000000000000000000000000123");
const DIRECT = Address.fromString("0x0000000000000000000000000000000000000124");
const OTHER = Address.fromString("0x0000000000000000000000000000000000000125");
const EXEC = Address.fromString("0xa16081f360e3847006db660bae1c6d1b2e17ec2a");
const ORG = Bytes.fromHexString("0x1111111111111111111111111111111111111111111111111111111111111111");
const TX = Bytes.fromHexString("0x2222222222222222222222222222222222222222222222222222222222222222");
const RETRY = Bytes.fromHexString("0x3333333333333333333333333333333333333333333333333333333333333333");
const ROTATED = Bytes.fromHexString("0x4444444444444444444444444444444444444444444444444444444444444444");
const REASON = Bytes.fromHexString("0x12345678");
const ID = BigInt.fromI32(7);
const ZERO = BigInt.zero();

function pid(address: Address): string { return address.toHexString() + "-" + ID.toString(); }
function initHybrid(address: Address): void {
  let p = new Proposal(pid(address));
  p.proposalId = ID;
  p.hybridVoting = address;
  p.creator = Address.zero();
  p.proposer = Address.zero();
  p.classesVersion = ZERO;
  p.title = "Fixture";
  p.descriptionHash = ORG;
  p.numOptions = 2;
  p.startTimestamp = BigInt.fromI32(1);
  p.endTimestamp = BigInt.fromI32(10);
  p.isHatRestricted = false;
  p.status = "Active";
  p.wasExecuted = false;
  p.executionFailed = false;
  p.createdAtBlock = BigInt.fromI32(1);
  p.transactionHash = TX;
  p.save();
}
function initDirect(address: Address): void {
  let p = new DDVProposal(pid(address));
  p.proposalId = ID;
  p.directDemocracyVoting = address;
  p.proposer = Address.zero();
  p.title = "Fixture";
  p.descriptionHash = ORG;
  p.numOptions = 2;
  p.startTimestamp = BigInt.fromI32(1);
  p.endTimestamp = BigInt.fromI32(10);
  p.isHatRestricted = false;
  p.status = "Active";
  p.executionFailed = false;
  p.createdAtBlock = BigInt.fromI32(1);
  p.transactionHash = TX;
  p.save();
}
function initExecutor(caller: Address | null): void {
  let org = new Organization(ORG);
  org.topHatId = BigInt.fromI32(1000);
  org.roleHatIds = [BigInt.fromI32(1001)];
  org.hybridVoting = HYBRID;
  org.directDemocracyVoting = DIRECT;
  org.deployedAt = BigInt.fromI32(1000);
  org.deployedAtBlock = BigInt.fromI32(100);
  org.transactionHash = TX;
  org.save();

  let e = new ExecutorContract(EXEC);
  e.organization = ORG;
  e.owner = Address.zero();
  e.allowedCaller = caller;
  e.hatsContract = Address.zero();
  e.isPaused = false;
  e.createdAt = BigInt.fromI32(1000);
  e.createdAtBlock = BigInt.fromI32(100);
  e.save();
}
function failure(address: Address): ethereum.Event {
  let e = newMockEvent();
  e.address = address;
  e.transaction.hash = TX;
  e.parameters = [
    new ethereum.EventParam("id", ethereum.Value.fromUnsignedBigInt(ID)),
    new ethereum.EventParam("winningIdx", ethereum.Value.fromUnsignedBigInt(ZERO)),
    new ethereum.EventParam("reason", ethereum.Value.fromBytes(REASON))
  ];
  return e;
}
function hybridWinner(executed: bool): HVWinner {
  let e = newMockEvent();
  e.address = HYBRID;
  e.parameters = [
    new ethereum.EventParam("id", ethereum.Value.fromUnsignedBigInt(ID)),
    new ethereum.EventParam("winningIdx", ethereum.Value.fromUnsignedBigInt(ZERO)),
    new ethereum.EventParam("valid", ethereum.Value.fromBoolean(true)),
    new ethereum.EventParam("executed", ethereum.Value.fromBoolean(executed)),
    new ethereum.EventParam("timestamp", ethereum.Value.fromUnsignedBigInt(BigInt.fromI32(200)))
  ];
  return changetype<HVWinner>(e);
}
function directWinner(): DDVWinner {
  let e = newMockEvent();
  e.address = DIRECT;
  e.parameters = [
    new ethereum.EventParam("id", ethereum.Value.fromUnsignedBigInt(ID)),
    new ethereum.EventParam("winningIdx", ethereum.Value.fromUnsignedBigInt(ZERO)),
    new ethereum.EventParam("valid", ethereum.Value.fromBoolean(true))
  ];
  return changetype<DDVWinner>(e);
}
function batch(tx: Bytes, calls: i32): void {
  let e = createBatchExecutedEvent(ID, BigInt.fromI32(calls));
  e.transaction.hash = tx;
  handleBatchExecuted(e);
}
function batchId(tx: Bytes): Bytes {
  return tx.concat(EXEC).concat(Bytes.fromByteArray(Bytes.fromBigInt(ID)));
}
function checkDirectFailure(): void {
  assert.fieldEquals("DDVProposal", pid(DIRECT), "executionFailed", "true");
  assert.fieldEquals("DDVProposal", pid(DIRECT), "executionError", REASON.toHexString());
}

describe("Execution retry indexing", () => {
  afterEach(() => clearStore());

  test("hybrid failure persists through Winner false and clears only on ProposalExecuted", () => {
    initHybrid(HYBRID);
    initHybrid(OTHER);
    hvFailed(changetype<HVFailed>(failure(HYBRID)));
    hvFailed(changetype<HVFailed>(failure(OTHER)));
    hvWinner(hybridWinner(false));
    assert.fieldEquals("Proposal", pid(HYBRID), "executionFailed", "true");
    assert.fieldEquals("Proposal", pid(HYBRID), "executionError", REASON.toHexString());
    assert.fieldEquals("Proposal", pid(HYBRID), "wasExecuted", "false");

    let e = newMockEvent();
    e.address = HYBRID;
    e.transaction.hash = RETRY;
    e.parameters = [
      new ethereum.EventParam("id", ethereum.Value.fromUnsignedBigInt(ID)),
      new ethereum.EventParam("winningIdx", ethereum.Value.fromUnsignedBigInt(ZERO)),
      new ethereum.EventParam("numCalls", ethereum.Value.fromUnsignedBigInt(BigInt.fromI32(1)))
    ];
    handleProposalExecuted(changetype<ProposalExecuted>(e));
    hvWinner(hybridWinner(true));
    assert.fieldEquals("Proposal", pid(HYBRID), "executionFailed", "false");
    assert.assertTrue(Proposal.load(pid(HYBRID))!.executionError === null);
    assert.fieldEquals("Proposal", pid(HYBRID), "wasExecuted", "true");
    assert.fieldEquals("Proposal", pid(HYBRID), "executedCallsCount", "1");
    assert.fieldEquals("Proposal", pid(OTHER), "executionFailed", "true");
  });

  test("DDV valid Winner alone does not imply execution; proven nonempty DDV retry clears only DDV", () => {
    initHybrid(HYBRID);
    initDirect(DIRECT);
    initExecutor(DIRECT);
    hvFailed(changetype<HVFailed>(failure(HYBRID)));
    ddvFailed(changetype<DDVFailed>(failure(DIRECT)));
    ddvWinner(directWinner());
    checkDirectFailure();
    batch(RETRY, 1);
    ddvWinner(directWinner());
    assert.fieldEquals("DDVProposal", pid(DIRECT), "executionFailed", "false");
    assert.assertTrue(DDVProposal.load(pid(DIRECT))!.executionError === null);
    assert.fieldEquals("Proposal", pid(HYBRID), "executionFailed", "true");
    assert.fieldEquals("BatchExecution", batchId(RETRY).toHexString(), "ddvProposal", pid(DIRECT));
  });

  test("HV's same-id batch and an empty DDV batch do not clear DDV failure", () => {
    initHybrid(HYBRID);
    initDirect(DIRECT);
    initExecutor(HYBRID);
    ddvFailed(changetype<DDVFailed>(failure(DIRECT)));
    batch(RETRY, 1);
    checkDirectFailure();

    let e = ExecutorContract.load(EXEC)!;
    e.allowedCaller = DIRECT;
    e.save();
    batch(ROTATED, 0);
    checkDirectFailure();
  });

  test("a same-transaction CallerSet makes the trailing BatchExecuted ambiguous", () => {
    initHybrid(HYBRID);
    initDirect(DIRECT);
    initExecutor(HYBRID);
    ddvFailed(changetype<DDVFailed>(failure(DIRECT)));
    let e = createCallerSetEvent(DIRECT);
    e.transaction.hash = ROTATED; // can be inside the HV batch itself
    handleCallerSet(e);
    batch(ROTATED, 1);
    checkDirectFailure();
    let stored = BatchExecution.load(batchId(ROTATED))!;
    assert.assertTrue(stored.hybridProposal === null);
    assert.assertTrue(stored.ddvProposal === null);

    // On a subsequent independently attributed transaction, success is safe to record.
    batch(RETRY, 1);
    assert.fieldEquals("DDVProposal", pid(DIRECT), "executionFailed", "false");
    assert.assertTrue(DDVProposal.load(pid(DIRECT))!.executionError === null);
  });

  test("unknown allowedCaller leaves DDV failure intact", () => {
    initDirect(DIRECT);
    initExecutor(null);
    ddvFailed(changetype<DDVFailed>(failure(DIRECT)));
    batch(RETRY, 1);
    checkDirectFailure();
  });
});
