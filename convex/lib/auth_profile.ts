import {
  MODEL_DEFAULT,
  RECOMMENDED_MODELS,
} from "../../src/lib/config/constants";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { rateLimiter } from "../rateLimiter";

type AuthProfile = Pick<
  Doc<"users">,
  "name" | "email" | "image" | "emailVerificationTime"
>;

export const createOpenChatUser = async (
  ctx: MutationCtx,
  isAnonymous: boolean,
  profile: AuthProfile
): Promise<Id<"users">> => {
  const userId = await ctx.db.insert("users", {
    ...profile,
    isAnonymous,
    preferredModel: MODEL_DEFAULT,
    disabledModels: [],
    favoriteModels: [...RECOMMENDED_MODELS],
  });
  const daily = isAnonymous ? "anonymousDaily" : "authenticatedDaily";
  const initial = { key: userId, count: 0 };
  try {
    await Promise.all([
      rateLimiter.limit(ctx, daily, initial),
      rateLimiter.limit(ctx, "standardMonthly", initial),
      rateLimiter.limit(ctx, "premiumMonthly", initial),
    ]);
  } catch (error) {
    console.error("Failed to initialize rate limits:", error);
  }
  return userId;
};
