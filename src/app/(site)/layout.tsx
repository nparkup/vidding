import { SiteFooter } from "@/components/SiteFooter";
import { SiteHeader } from "@/components/SiteHeader";
import { SiteBanner } from "@/components/Cfg";
import { PageReset } from "@/components/PageReset";
import { PredLeaveGuard } from "@/components/PredLeaveGuard";
import { BuyBar } from "@/components/checkout/BuyNudge";
import { LegalModal } from "@/components/legal/LegalModal";

export default function SiteLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <SiteBanner />
      <SiteHeader />
      <BuyBar />
      <main>
        <PageReset>{children}</PageReset>
      </main>
      <SiteFooter />
      <PredLeaveGuard />
      <LegalModal />
    </>
  );
}
