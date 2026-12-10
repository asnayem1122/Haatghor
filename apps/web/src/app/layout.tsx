import type { Metadata } from "next";
import type { ReactNode } from "react";
import "./globals.css";

export const metadata: Metadata = {
  title: {
    default: "Haatghor",
    template: "%s | Haatghor",
  },
  description: "Multi-tenant commerce platform for Bangladeshi merchants.",
  icons: {
    icon: [
      {
        url: "/favicon.ico",
      },
      {
        url: "/brand/haatghor-favicon.svg",
        type: "image/svg+xml",
      },
    ],
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: ReactNode;
}>) {
  return (
    <html lang="en">
      <body className="min-h-screen bg-[#FAF7F2] text-[#16211D] antialiased">
        {children}
      </body>
    </html>
  );
}
