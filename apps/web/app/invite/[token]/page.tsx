import { invitationInfo } from "@ocean/services";
import { InviteForm } from "./InviteForm";
import { cookieT } from "@/lib/server/i18n";

export async function generateMetadata() {
  const t = await cookieT();
  return { title: t("Accept invitation") };
}

export default async function InvitePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const t = await cookieT();
  const info = /^[A-Za-z0-9_-]{20,100}$/.test(token) ? await invitationInfo(token) : null;
  return (
    <div className="flex min-h-full items-center justify-center bg-sidebar px-4">
      <div className="panel w-full max-w-[420px] p-6">
        <h1 className="mb-1 text-[17px] font-semibold">{t("Ocean Delivery invitation")}</h1>
        {info ? (
          <>
            <p className="mb-5 text-[13px] text-ink-2">{t("Set a password for {email} to join {organization}.").split(/(\{email\}|\{organization\})/).map((part, i) => part === "{email}" ? <b key={i}>{info.email}</b> : part === "{organization}" ? <b key={i}>{info.organization}</b> : part)}</p>
            <InviteForm token={token} />
          </>
        ) : (
          <p className="text-[13px] text-ink-2">{t("This invitation is invalid, was already used, or has expired. Ask your administrator for a new one.")}</p>
        )}
      </div>
    </div>
  );
}
