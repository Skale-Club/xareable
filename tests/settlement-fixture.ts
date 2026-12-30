import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import pg from "pg";
import Stripe from "stripe";
import express from "express";
import { once } from "node:events";
import { createAdminSupabase } from "../server/supabase.js";
import { claimGeneration, recoverGenerations } from "../server/services/generation-jobs.js";
import { settleAttempt } from "../server/services/billing-settlement.js";
import stripeRouter from "../server/routes/stripe.routes.js";
import { runOverageBillingBatch } from "../server/stripe.js";

assert.equal(process.env.DATABASE_URL,"postgres://postgres@db/xar_fixture");
const pgdb = new pg.Client({ connectionString: process.env.DATABASE_URL });
await pgdb.connect();
const db = createAdminSupabase();
const user = (await pgdb.query("select id from auth.users where email='fixture@example.invalid'")).rows[0].id;
const app = express();
app.use(express.json({ verify(req, _res, buf) { Object.assign(req, { rawBody: buf }); } }), stripeRouter);
const server = app.listen(0, "127.0.0.1");
await once(server, "listening");
const url = "http://127.0.0.1:" + (server.address() as {port:number}).port + "/api/stripe/webhook";
const secret = randomUUID();
const stripe = new Stripe("sk_test_" + randomUUID());
const send = (id: string, variant = "valid") => {
  const payload = JSON.stringify({ id, type: "invoice.paid", livemode: false,
    data: { object: { id:"in_fixture", customer:"cus_fixture", status:"paid", billing_reason:"subscription_cycle",
      period_end:1800000000, parent:{subscription_details:{subscription:"sub_fixture"}} } } });
  const header = stripe.webhooks.generateTestHeaderString({ payload, secret:variant==="wrong"?randomUUID():secret });
  return fetch(url,{ method:"POST", headers: { "content-type":"application/json", "stripe-signature":variant==="missing"?"":header },
    body:variant==="tampered"?payload+" ":payload }).then(r=>r.status);
};
try {
  process.env.STRIPE_SECRET_KEY = "sk_test_" + randomUUID();
  assert.equal((await runOverageBillingBatch()).processed,0);
  assert.equal(await send("evt_off"),400);
  process.env.XAREABLE_STRIPE_MODE = "test";
  assert.equal(await send("evt_nosecret"),400);
  process.env.STRIPE_WEBHOOK_SECRET = secret;
  for(const variant of ["wrong","missing","tampered"]) assert.equal(await send("evt_invalid",variant),400);
  assert.equal((await pgdb.query("select * from stripe_webhook_events")).rowCount,0);
  assert.equal(await send("evt_one"),500);
  assert.equal((await pgdb.query("select * from stripe_webhook_events where processed_at is null")).rowCount,1);
  const plan = (await pgdb.query("insert into billing_plans(plan_key,display_name,billing_interval,included_credits_micros) values('demo','Demo','month',1000000) returning id")).rows[0].id;
  await pgdb.query("update user_billing_profiles set stripe_customer_id='cus_fixture', stripe_subscription_id='sub_fixture', subscription_status='active', billing_plan_id=$2, pending_overage_micros=5000123 where user_id=$1",[user,plan]);
  assert.deepEqual(await Promise.all([send("evt_one"),send("evt_one"),send("evt_two")]),[200,200,200]);
  assert.equal((await pgdb.query("select * from billing_ledger where entry_type='included_credit_grant'")).rowCount,1);
  assert.equal((await pgdb.query("select * from stripe_webhook_events where processed_at is not null")).rowCount,2);
  console.log("Stripe disabled gate, SDK signatures, delayed mapping, concurrent replay passed");

  const reserve = () => db.rpc("reserve_overage",{p_user:user,p_days:7,p_minimum:1}).throwOnError();
  const [first,second] = await Promise.all([reserve(),reserve()]);
  const attempt=first.data;
  assert.equal(attempt.id,second.data.id);
  assert.equal(attempt.amount_micros,5000000);
  let charges=0;
  const invoice:any={id:"in_over",customer:"cus_fixture",metadata:{attempt:attempt.id},currency:"usd",status:"draft",
    total:500,amount_due:500,lines:{data:[],has_more:false}};
  const gateway:any={invoices:{
    create: async (params:any)=>{assert.equal(params.pending_invoice_items_behavior,"exclude");return invoice;},
    retrieve:async()=>invoice,
    finalizeInvoice:async()=>{invoice.status="open";return invoice;},
    pay:async()=>{
      charges++; invoice.status="paid"; invoice.amount_paid=500;invoice.amount_remaining=0;
      await pgdb.query("update user_billing_profiles set pending_overage_micros=pending_overage_micros+2000000 where user_id=$1",[user]);
      return invoice;
    },
  },invoiceItems:{create:async(params:any)=>{assert.equal(params.invoice,invoice.id);invoice.lines.data.push(params);}}};
  await pgdb.query("create function reject_ledger() returns trigger language plpgsql as $$begin raise exception 'synthetic failure'; end$$; create trigger fail_ledger before insert on billing_ledger for each row execute function reject_ledger()");
  await assert.rejects(settleAttempt(db,gateway,attempt));
  const balance = async()=>Number((await pgdb.query("select pending_overage_micros from user_billing_profiles where user_id=$1",[user])).rows[0].pending_overage_micros);
  assert.equal(await balance(),7000123);
  await pgdb.query("drop trigger fail_ledger on billing_ledger");
  invoice.amount_paid=0;
  await assert.rejects(settleAttempt(db,gateway,attempt));
  invoice.amount_paid=500;
  assert.equal(await settleAttempt(db,gateway,(await reserve()).data),true);
  assert.equal(await settleAttempt(db,gateway,attempt),false);
  assert.equal(await balance(),2000123);
  assert.equal(charges,1);
  console.log("Overage line binding, fractional carry, concurrent usage, rollback and payment retry passed");

  const key=randomUUID();
  const claims=await Promise.all([claimGeneration(user,key,"generate"),claimGeneration(user,key,"generate")]);
  assert.equal(claims.filter(Boolean).length,1);
  const postId=claims.find(Boolean);
  await db.from("generation_jobs").update({state:"ready",result:{
    post:{image_url:"https://example.invalid/image",content_type:"image"},debit:true,model:"subscription_overage",
    usage:{cost_usd_micros:100,charged_amount_micros:120}
  }}).eq("idem",key).throwOnError();
  await pgdb.query("create trigger fail_debit before insert on usage_events for each row execute function reject_ledger()");
  assert.equal((await recoverGenerations()).failed,1);
  assert.equal((await pgdb.query("select * from posts where id=$1",[postId])).rowCount,0);
  await pgdb.query("drop trigger fail_debit on usage_events");
  const finish=()=>db.rpc("finish_generation",{p_user:user,p_key:key}).throwOnError();
  await Promise.all([finish(),finish()]);
  assert.equal((await pgdb.query("select * from posts where id=$1",[postId])).rowCount,1);
  assert.equal((await pgdb.query("select * from usage_events where post_id=$1",[postId])).rowCount,1);
  console.log("One generation claim, atomic rollback, concurrent recovery passed");
} finally {
  server.close();
  await pgdb.end();
  delete process.env.STRIPE_SECRET_KEY;
  delete process.env.STRIPE_WEBHOOK_SECRET;
  delete process.env.XAREABLE_STRIPE_MODE;
}
