import "jsr:@supabase/functions-js/edge-runtime.d.ts";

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

    if (!email) {
      return new Response(JSON.stringify({ error: "Email required" }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const ADMIN_EMAIL = "kadiryagiz4411@gmail.com";

    console.log(`[NEW USER] Email: ${email}, Name: ${full_name || 'N/A'}`);

    // Send admin notification email
    // We use Supabase's built-in SMTP via the resend-compatible endpoint
    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

    const now = new Date().toISOString();
    const emailBody = `
🆕 New Sovereign User Registered

Email: ${email}
Name: ${full_name || 'Not provided'}
Time: ${now}

→ Log in to Admin panel to see user details: https://sovereignapp.pro/admin
    `.trim();

    // Send via Supabase built-in email (uses project SMTP)
    const emailRes = await fetch(`${supabaseUrl}/functions/v1/send-admin-email`, {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${serviceKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        to: ADMIN_EMAIL,
        subject: `🆕 New Sovereign User: ${email}`,
        body: emailBody,
      }),
    }).catch(() => null);

    // Try sending via Resend-compatible SMTP using Supabase edge email
    const emailSendRes = await fetch(`${supabaseUrl}/functions/v1/resend-email`, {
      method: "POST", 
      headers: {
        "Authorization": `Bearer ${serviceKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: "Sovereign App <noreply@sovereignapp.pro>",
        to: [ADMIN_EMAIL],
        subject: `🆕 New Sovereign User: ${email}`,
        html: `
          <div style="font-family: sans-serif; max-width: 500px; margin: 0 auto; padding: 24px; background: #1a1a1a; color: #fff; border-radius: 12px;">
            <h2 style="color: #d4a537; margin-top: 0;">🆕 New User Registered</h2>
            <table style="width: 100%; border-collapse: collapse;">
              <tr><td style="padding: 8px 0; color: #aaa;">Email:</td><td style="padding: 8px 0; font-weight: bold;">${escapeHtml(email)}</td></tr>
              <tr><td style="padding: 8px 0; color: #aaa;">Name:</td><td style="padding: 8px 0;">${escapeHtml(full_name || 'Not provided')}</td></tr>
              <tr><td style="padding: 8px 0; color: #aaa;">Time:</td><td style="padding: 8px 0;">${now}</td></tr>
            </table>
            <a href="https://sovereignapp.pro/admin" style="display: inline-block; margin-top: 16px; padding: 10px 20px; background: #d4a537; color: #000; border-radius: 8px; text-decoration: none; font-weight: bold;">
              View in Admin Panel →
            </a>
          </div>
        `,
      }),
    }).catch(() => null);

    if (emailSendRes?.ok) {
      console.log(`[EMAIL SENT] New user notification sent to ${ADMIN_EMAIL}`);
    } else {
      console.log(`[EMAIL FALLBACK] Could not send via resend, logged: ${email}`);
    }

    return new Response(
      JSON.stringify({ success: true, notified: ADMIN_EMAIL }),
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
