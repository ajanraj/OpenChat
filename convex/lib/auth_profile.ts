import {
  MODEL_DEFAULT,
  RECOMMENDED_MODELS,
} from "../../src/lib/config/constants";
import type { Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { rateLimiter } from "../rateLimiter";

export const createOpenChatUser = async (
  ctx: MutationCtx
): Promise<Id<"users">> => {
  const userId = await ctx.db.insert("users", {
    preferredModel: MODEL_DEFAULT,
    disabledModels: [],
    favoriteModels: [...RECOMMENDED_MODELS],
  });
  const initial = { key: userId, count: 0 };
  try {
    await Promise.all([
      rateLimiter.limit(ctx, "authenticatedDaily", initial),
      rateLimiter.limit(ctx, "standardMonthly", initial),
      rateLimiter.limit(ctx, "premiumMonthly", initial),
    ]);
  } catch (error) {
    console.error("Failed to initialize rate limits:", error);
  }
  return userId;
};
