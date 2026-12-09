import type { Metadata } from "next";
import Link from "next/link";
import { PolicyShell, type PolicySection } from "../community-rules/policy-shell";

export const metadata: Metadata = {
  title: "Privacy",
  description: "How Spill handles your information and protects your pseudonymous identity.",
};

const sections: PolicySection[] = [
  {
    id: "what-we-collect",
    title: "What we collect",
    content: (
      <>
        <p>
          We collect the account details you provide, the posts and replies you create, and basic
          technical information needed to run and protect the service. This can include device,
          browser, and security log information.
        </p>
      </>
    ),
  },
  {
    id: "how-we-use-it",
    title: "How we use it",
    content: (
      <>
        <p>
          We use information to operate Spill, personalize your feed, prevent abuse, respond to
          reports, and understand whether the product is working well. We do not sell your
          personal information.
        </p>
      </>
    ),
  },
  {
    id: "pseudonymity",
    title: "Pseudonymity and identity",
    content: (
      <>
        <p>
          Your pseudonym is public; your account email is not. Even when you post anonymously to
          the community feed, your identity stays hidden from other students and ordinary
          moderators.
        </p>
        <p>
          For serious safety escalations, Spill uses a three-key identity reveal safeguard: three
          independent authorized keyholders must review the justification and approve the request
          before an anonymous author’s identity can be unsealed, and every request, decision, and
          view is recorded in an audit log.
        </p>
      </>
    ),
  },
  {
    id: "sharing",
    title: "When information is shared",
    content: (
      <>
        <p>
          We share only what is needed with service providers that help us host, secure, and
          maintain Spill. We may also disclose information when required by law or when necessary
          to protect someone from serious harm.
        </p>
      </>
    ),
  },
  {
    id: "publication-check",
    title: "Checking public drafts",
    content: (
      <p>
        When you submit content for the public feed, Spill sends the draft text and any attached photo
        to a moderation model running on the Spill server for a publication check. The model receives
        the draft without your account email or session credentials. Private Campus issues use a
        separate human review process.
      </p>
    ),
  },
  {
    id: "your-choices",
    title: "Your choices",
    content: (
      <>
        <p>
          You can edit or remove your posts, adjust feed and privacy settings, and request access
          to or deletion of your account information. Sealed evidence tied to active safety reports
          may be retained briefly for security, dispute, or legal obligations before removal.
        </p>
        <p>
          Privacy questions or data requests can be submitted through{" "}
          <Link href="/issues">Campus issues</Link> or raised with campus administration.
        </p>
      </>
    ),
  },
];

export default function PrivacyPage() {
  return (
    <PolicyShell
      title="Privacy should feel clear."
      description="Your trust matters more than data collection. Here is the short, plain-language version of what Spill knows and why."
      sections={sections}
    />
  );
}
