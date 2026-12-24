import { connection } from "next/server";
import { AdminConsole } from "../_components/admin-console";
import { stickerLimitsFromEnvironment } from "../_lib/sticker-preflight.mts";

export default async function AdminPage() {
  await connection();
  return <AdminConsole stickerLimits={stickerLimitsFromEnvironment(process.env)} />;
}
