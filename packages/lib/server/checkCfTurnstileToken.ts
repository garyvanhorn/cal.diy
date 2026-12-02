import process from "node:process";
import { HttpError } from "../http-error";

export const INVALID_CLOUDFLARE_TOKEN_ERROR = "Invalid cloudflare token";

// Public booking and verify-code endpoints send email to arbitrary addresses, so a missing
// secret in production must block requests instead of silently turning the check off.
function isTurnstileRequired() {
  return process.env.NODE_ENV === "production" && !process.env.NEXT_PUBLIC_IS_E2E;
}

export async function checkCfTurnstileToken({ token, remoteIp }: { token?: string; remoteIp: string }) {
  const secret = process.env.CLOUDFLARE_TURNSTILE_SECRET;

  if (process.env.NEXT_PUBLIC_IS_E2E) {
    return { success: true };
  }

  if (!secret) {
    if (isTurnstileRequired()) {
      throw new HttpError({
        statusCode: 503,
        message: "Bot protection is not configured on this server",
      });
    }
    return { success: true };
  }

  if (!token) {
    throw new HttpError({ statusCode: 401, message: "No cloudflare token - please try again" });
  }

  const form = new URLSearchParams();
  form.append("secret", secret);
  form.append("response", token);
  form.append("remoteip", remoteIp);

  let data: { success?: boolean };
  try {
    const result = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
      method: "POST",
      body: form,
    });
    data = await result.json();
  } catch {
    throw new HttpError({ statusCode: 503, message: "Unable to verify cloudflare token - please try again" });
  }

  if (!data.success) {
    throw new HttpError({ statusCode: 401, message: INVALID_CLOUDFLARE_TOKEN_ERROR });
  }

  return data;
}
