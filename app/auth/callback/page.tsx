import type { Metadata } from "next";
import { AuthCallbackPage } from "@/features/auth/auth-callback-page";

export const metadata: Metadata = {
  title: "تفعيل الحساب",
};

export default function Page() {
  return <AuthCallbackPage />;
}
