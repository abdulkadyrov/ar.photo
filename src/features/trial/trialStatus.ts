import { z } from "zod";
import { getSupabaseBrowserClient } from "../../shared/api/supabase";
const statusSchema = z.object({
  eligible: z.boolean(),
  isDemo: z.boolean(),
  itemId: z.string().uuid().nullable(),
  readyAt: z.string().nullable(),
  expiresAt: z.string().nullable(),
  expired: z.boolean(),
  upgraded: z.boolean(),
});
export type TrialStatus = z.infer<typeof statusSchema>;
export async function getTrialStatus(accountId: string): Promise<TrialStatus> {
  const client = getSupabaseBrowserClient();
  if (!client)
    return {
      eligible: false,
      isDemo: false,
      itemId: null,
      readyAt: null,
      expiresAt: null,
      expired: false,
      upgraded: false,
    };
  const { data, error } = await client.rpc("get_account_demo_status", { p_account_id: accountId });
  if (error) throw error;
  return statusSchema.parse(data);
}
