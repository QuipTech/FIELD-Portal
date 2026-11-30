import Image from "next/image";
import { LinkButton } from "@/components/ui/linkButton";

const NotFound = () => (
  <main className="flex min-h-dvh flex-col items-center justify-center gap-4 bg-surfaceGray p-6 text-center">
    <Image
      src="/quiptechFieldLogo.png"
      alt="QuipTech FIELD"
      width={200}
      height={67}
      className="h-10 w-auto dark:brightness-0 dark:invert"
    />
    <h1 className="text-[22px] font-medium text-ink">Page not found</h1>
    <p className="max-w-[40ch] text-sm text-bodyGray">The page you&apos;re looking for doesn&apos;t exist or has moved.</p>
    <LinkButton href="/dashboard" variant="primary">
      Go to dashboard
    </LinkButton>
  </main>
);

export default NotFound;
