import express from 'express';
import admin from "firebase-admin";
import { createClient } from '@supabase/supabase-js';
import dotenv from "dotenv";
import cors from "cors";
import Razorpay from "razorpay";
import crypto from "crypto";

dotenv.config();
const razorpay = new Razorpay({
    key_id: process.env.RAZORPAY_KEY_ID,
    key_secret: process.env.RAZORPAY_KEY_SECRET
});

const app = express();
app.use(express.json());
app.use(cors());
// Initialize Firebase Admin
if (!admin.apps.length) {
    admin.initializeApp({
        credential: admin.credential.cert(JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT)),
    });
}

// Initialize Supabase (Service Role key)
const supabase = createClient(
    process.env.SUPABASE_URL,
    process.env.SUPABASE_SERVICE_ROLE_KEY
);

// Only admin can call this API
app.post("/create-team-member", async (req, res) => {
    try {
        const { full_name, email, phone, role } = req.body;

        if (!["support", "sales"].includes(role)) {
            return res.status(400).json({ error: "Invalid role" });
        }

        // 1. Create user in Firebase
        const userRecord = await admin.auth().createUser({
            displayName: full_name,
            phoneNumber: phone
        });

        // 2. Store in Supabase
        const { data, error } = await supabase
            .from("users")
            .insert([
                {
                    firebase_uid: userRecord.uid,
                    full_name,
                    email,
                    phone,
                    role,
                },
            ]);

        if (error) {
            return res.status(400).json({ error: error.message });
        }

        res.json({ message: "Team member created", uid: userRecord.uid });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});
app.post("/remove-team-member", async (req, res) => {
    try {
        await admin.auth().deleteUser(req.body.uid);
        return true;
    } catch (err) {
        console.error("Error deleting Firebase user:", err);
    }
})

app.post("/api/create-plan", async (req, res) => {
    const plan = await razorpay.plans.create({
        period: "yearly",
        interval: 1,
        item: {
            name: "Yearly Plan",
            amount: 1499 * 100,
            currency: "INR"
        }
    });
})
//plan_RAHPhdD6fa0i35 monthly
//plan_RAHQqgnkrhvsUy yearly
app.post("/api/create-subscription", async (req, res) => {
    const { plan, userId } = req.body;
    const subscription = await razorpay.subscriptions.create({
        plan_id: plan.id,
        customer_notify: 1,
        total_count: 12
    });
    //supabase save
    let start_date = new Date();
    let end_date = new Date();
    if (plan.type == "monthly") {
        end_date.setMonth(start_date.getMonth() + 1);
    } else {
        end_date.setFullYear(start_date.getFullYear() + 1);
    }
    await supabase.from("subscriptions").upsert({
        subscription_id: subscription.id,
        user_id: userId,
        type: plan.type,
        start_date,
        end_date,
        is_active: false
    }, { onConflict: "user_id" }).select().single();
    res.json(subscription);
})
app.post("/api/verify-payment", async (req, res) => {
    const { razorpay_payment_id, razorpay_subscription_id, razorpay_signature } = req.body;
    const hmac = crypto.createHmac("sha256", process.env.RAZORPAY_KEY_SECRET);
    hmac.update(razorpay_payment_id + "|" + razorpay_subscription_id);
    const generatedSignature = hmac.digest("hex");
    if (generatedSignature === razorpay_signature) {
        //supabase update
        const { data } = await supabase.from("subscriptions").upsert({
            subscription_id: razorpay_subscription_id,
            is_active: true,
            payment_reference: {
                razorpay_payment_id,
                razorpay_subscription_id,
                razorpay_signature
            }
        }, { onConflict: "subscription_id" }).select().single();
        res.json({ success: true });
    } else {
        res.json({ success: false });
    }
})
app.post("/api/cancel-subscription", async (req, res) => {
    const { subscriptionId } = req.body;
    try {
        const cancelled = await razorpay.subscriptions.cancel(subscriptionId);
        res.json({ success: true });
    }
    catch (err) {
        res.json({ success: false });
    }
})
app.post("/api/refund", async (req, res) => {
    const { paymentId, amount } = req.body;
    try {
        const refund = await razorpay.payments.refund(paymentId, { amount });
        res.json({ success: true });
    }
    catch (err) {
        res.json({ success: false });
    }
})
app.listen(3000, () => {
    console.log("Server running on port 3000");
});