import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { ownerEmails } from "../_shared/ownerIdentity.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version",
};

function clip(value: unknown, max: number): string {
  return typeof value === "string" ? value.replace(/[\r\n]+/g, " ").trim().slice(0, max) : "";
}

function escapeHtml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }

  try {
    // Only the database trigger (notify_new_user_signup) calls this, with the service role
    // key as the bearer. Anyone else is refused before any body is read, so the endpoint
    // cannot be used to send admin email or to spend the platform OpenAI key.
    const presented = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
    const expected = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
    if (!expected || !timingSafeEqual(presented, expected)) {
      return new Response(JSON.stringify({ error: "forbidden" }), {
        status: 403,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const payload = await req.json();
    const email = clip(payload?.email, 254);
    const full_name = clip(payload?.full_name, 120);

    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return new Response(JSON.stringify({ error: "Email required" }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // Recipient comes from configuration only: ADMIN_NOTIFY_EMAIL, else the first OWNER_EMAILS entry.
    const ADMIN_EMAIL = (Deno.env.get("ADMIN_NOTIFY_EMAIL") ?? "").trim() || ownerEmails()[0] || "";

    // No e-mail address or name in the provider logs.
    console.log("[notify-new-user] new sign-up received");

    // Admin notification email through Resend. It is optional: without RESEND_API_KEY the signup is
    // only logged and the response says so (no fake success, no calls to functions that do not exist).
    const resendKey = Deno.env.get("RESEND_API_KEY") ?? "";
    const now = new Date().toISOString();
    let notified = false;
    let reason: string | undefined;

    if (!resendKey) {
      reason = "email_provider_not_configured";
      console.warn("[notify-new-user] RESEND_API_KEY is not set; admin email skipped");
    } else if (!ADMIN_EMAIL) {
      reason = "admin_recipient_not_configured";
      console.warn("[notify-new-user] neither ADMIN_NOTIFY_EMAIL nor OWNER_EMAILS is set; admin email skipped");
    } else {
      const payload = JSON.stringify({
        from: "Sovereign App <noreply@sovereignapp.pro>",
        to: [ADMIN_EMAIL],
        subject: `New Sovereign user: ${email}`,
        text: `New Sovereign user registered.\nEmail: ${email}\nName: ${String(full_name || "Not provided").replace(/[<>]/g, "")}\nTime: ${now}`,
        html: `
          <div style="font-family: sans-serif; max-width: 500px; margin: 0 auto; padding: 24px; background: #1a1a1a; color: #fff; border-radius: 12px;">
            <h2 style="color: #d4a537; margin-top: 0;">New User Registered</h2>
            <table style="width: 100%; border-collapse: collapse;">
              <tr><td style="padding: 8px 0; color: #aaa;">Email:</td><td style="padding: 8px 0; font-weight: bold;">${escapeHtml(email)}</td></tr>
              <tr><td style="padding: 8px 0; color: #aaa;">Name:</td><td style="padding: 8px 0;">${escapeHtml(full_name || 'Not provided')}</td></tr>
              <tr><td style="padding: 8px 0; color: #aaa;">Time:</td><td style="padding: 8px 0;">${now}</td></tr>
            </table>
            <a href="https://sovereignapp.pro/admin" style="display: inline-block; margin-top: 16px; padding: 10px 20px; background: #d4a537; color: #000; border-radius: 8px; text-decoration: none; font-weight: bold;">
              View in Admin Panel
            </a>
          </div>
        `,
      });
      let lastStatus: number | null = null;
      for (let attempt = 1; attempt <= 3; attempt += 1) {
        const emailRes = await fetch("https://api.resend.com/emails", {
          method: "POST",
          headers: {
            "Authorization": `Bearer ${resendKey}`,
            "Content-Type": "application/json",
            "Idempotency-Key": `signup-admin-${email}`.slice(0, 120),
          },
          body: payload,
        }).catch(() => null);
        lastStatus = emailRes?.status ?? null;
        const acceptedBody = emailRes ? await emailRes.json().catch(() => ({})) as { id?: string } : {};
        if (emailRes?.ok && typeof acceptedBody.id === "string" && acceptedBody.id) {
          notified = true;
          reason = "accepted_not_delivered";
          break;
        }
        const retryable = lastStatus === null || lastStatus === 429 || lastStatus >= 500;
        if (!retryable || attempt === 3) {
          reason = "email_provider_rejected";
          console.error(`[notify-new-user] Resend did not accept the message (status ${lastStatus ?? "no response"})`);
          break;
        }
        await new Promise((resolve) => setTimeout(resolve, 150 * attempt));
      }
    }

    return new Response(
      JSON.stringify({ success: true, notified, delivered: false, ...(reason ? { reason } : {}) }),
      { headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );

  } catch (error) {
    console.error("Notification error:", error);
    return new Response(
      JSON.stringify({ error: "Failed to send notification" }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }
});
