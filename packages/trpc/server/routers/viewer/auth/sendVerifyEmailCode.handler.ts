import { sendEmailVerificationByCode } from "@calcom/features/auth/lib/verifyEmail";
import { getEventTypeService } from "@calcom/features/eventtypes/di/EventTypeService.container";
import { checkRateLimitAndThrowError } from "@calcom/lib/checkRateLimitAndThrowError";
import getIP from "@calcom/lib/getIP";
import { HttpError } from "@calcom/lib/http-error";
import { checkCfTurnstileToken } from "@calcom/lib/server/checkCfTurnstileToken";
import { hashEmail, piiHasher } from "@calcom/lib/server/PiiHasher";
import { TRPCError } from "@trpc/server";
import type { NextApiRequest } from "next";
import type { TRPCContext } from "../../../createContext";
import { httpStatusToTrpcCode } from "../../../lib/toTRPCError";
import type { TSendVerifyEmailCodeSchema } from "./sendVerifyEmailCode.schema";

type SendVerifyEmailCode = {
  input: TSendVerifyEmailCodeSchema;
  req: TRPCContext["req"] | undefined;
};

export const sendVerifyEmailCodeHandler = async ({ input, req }: SendVerifyEmailCode) => {
  const remoteIp = req ? getIP(req as NextApiRequest) : "";
  // This public endpoint emails any address it is given, so it needs the same bot check as booking.
  try {
    await checkCfTurnstileToken({ token: input.cfToken, remoteIp });
  } catch (error) {
    if (error instanceof HttpError) {
      throw new TRPCError({ code: httpStatusToTrpcCode(error.statusCode), message: error.message });
    }
    throw error;
  }
  const identifier = req ? piiHasher.hash(remoteIp) : hashEmail(input.email);
  return sendVerifyEmailCode({ input, identifier });
};

export const sendVerifyEmailCode = async ({
  input,
  identifier,
}: {
  input: TSendVerifyEmailCodeSchema;
  identifier: string;
}) => {
  await checkRateLimitAndThrowError({
    rateLimitingType: "core",
    identifier: `sendVerifyEmailCode:${identifier}`,
  });

  let hideBranding = false;
  if (input.eventTypeId) {
    const eventTypeService = getEventTypeService();
    hideBranding = await eventTypeService.shouldHideBrandingForEventType(input.eventTypeId);
  }

  return await sendEmailVerificationByCode({
    email: input.email,
    username: input.username,
    language: input.language,
    isVerifyingEmail: input.isVerifyingEmail,
    hideBranding,
  });
};
