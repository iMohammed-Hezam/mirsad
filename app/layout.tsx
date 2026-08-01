import type { Metadata } from "next";
import { Cairo } from "next/font/google";
import { headers } from "next/headers";
import { EnvironmentBadge } from "@/components/environment-badge";
import { AppProviders } from "@/components/providers";
import "./globals.css";

const cairo = Cairo({
  variable: "--font-cairo",
  subsets: ["arabic", "latin"],
  display: "swap",
});

export async function generateMetadata(): Promise<Metadata> {
  const requestHeaders = await headers();
  const host = requestHeaders.get("x-forwarded-host") ?? requestHeaders.get("host") ?? "localhost:3000";
  const protocol = requestHeaders.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https");
  const origin = `${protocol}://${host}`;
  const title = "مِرصد | متابعة الأهداف والمهام";
  const description = "نظام عربي متكامل لمتابعة أهداف ومهام الأقسام وقياس الأداء.";
  const image = new URL("/og.png", origin).toString();
  return {
    metadataBase: new URL(origin),
    title: { default: title, template: "%s | مِرصد" },
    description,
    openGraph: {
      type: "website",
      locale: "ar_SA",
      title,
      description,
      images: [{ url: image, width: 1731, height: 909, alt: "مِرصد — نظام متابعة أهداف ومهام الأقسام" }],
    },
    twitter: { card: "summary_large_image", title, description, images: [image] },
  };
}

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="ar" dir="rtl" suppressHydrationWarning>
      <body className={`${cairo.variable} antialiased`}>
        <AppProviders>
          <EnvironmentBadge />
          {children}
        </AppProviders>
      </body>
    </html>
  );
}
