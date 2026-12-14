import React from "react";
import { BrandLogo } from "../components/BrandLogo";

type PublicPageProps = {
  appDomain?: string;
  onNavigate: (path: string) => void;
};

const effectiveDate = "December 14, 2026";

const shellStyle: React.CSSProperties = {
  minHeight: "100vh",
  color: "#F4F7FF",
  background: "radial-gradient(ellipse at 14% 0%, rgba(61, 92, 201, .18), transparent 40%), #080D19",
};

const headerStyle: React.CSSProperties = {
  height: 76,
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: 20,
  padding: "0 clamp(20px, 5vw, 72px)",
  borderBottom: "1px solid rgba(148, 163, 184, .16)",
  background: "rgba(8, 13, 25, .82)",
};

const contentStyle: React.CSSProperties = {
  width: "min(920px, calc(100% - 40px))",
  margin: "0 auto",
  padding: "clamp(52px, 8vw, 96px) 0 72px",
};

const titleStyle: React.CSSProperties = {
  margin: "10px 0 12px",
  color: "#F8FAFF",
  fontSize: "clamp(36px, 6vw, 58px)",
  lineHeight: 1.08,
  letterSpacing: "-.04em",
};

const bodyStyle: React.CSSProperties = {
  color: "#B8C2D8",
  fontSize: 16,
  lineHeight: 1.75,
};

const sectionStyle: React.CSSProperties = {
  marginTop: 30,
  paddingTop: 22,
  borderTop: "1px solid rgba(148, 163, 184, .16)",
};

const primaryLinkStyle: React.CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  minHeight: 44,
  padding: "0 18px",
  borderRadius: 12,
  background: "linear-gradient(110deg, #635BFF, #3288F5)",
  color: "white",
  fontWeight: 700,
  textDecoration: "none",
};

const quietLinkStyle: React.CSSProperties = {
  color: "#BAC9FF",
  textDecorationColor: "rgba(186, 201, 255, .5)",
  textUnderlineOffset: 4,
};

const sections = {
  privacy: [
    {
      title: "Information the service handles",
      paragraphs: [
        "Account information such as your name and email address is used to create and secure your MyYTStudio account. If you connect Google or YouTube, the service receives the profile, channel, video, and analytics information permitted by the scopes you approve.",
        "The service also handles content and settings you provide, including uploaded video and thumbnail files, titles, descriptions, tags, schedules, publishing history, and support messages. Basic security and operational records may be created when you use the service.",
        "MyYTStudio uses essential session cookies to keep you signed in and may use browser storage for preferences or referral information. The service does not use third-party advertising cookies.",
      ],
    },
    {
      title: "How Google and YouTube data is used",
      paragraphs: [
        "MyYTStudio uses YouTube API Services and Google user data only to provide the features you request: signing in, showing connected YouTube channels and their data, preparing or publishing videos, scheduling channel activity, and displaying YouTube analytics. It is not sold and is not used to serve advertising. Google user data is not used for personalized advertising.",
        "Google OAuth tokens are encrypted before storage. You can revoke MyYTStudio access from your Google Account security settings at any time. When access is revoked, we stop using the associated authorization and delete the related stored Google and YouTube API data as soon as possible, no later than 7 calendar days. Revocation can stop channel features from working until you reconnect it.",
      ],
    },
    {
      title: "Browser extension",
      paragraphs: [
        "When you open the MyYTStudio browser extension and scan a page, it reads visible video links and related titles or thumbnails from the current tab. If you choose to import or schedule selected items, those links and details are sent to your authenticated MyYTStudio workspace to perform that action. The extension reads your MyYTStudio session cookie only to authenticate requests to MyYTStudio. Instagram page requests use your browser session directly; the extension does not send Instagram login cookies to MyYTStudio.",
      ],
    },
    {
      title: "Service providers",
      paragraphs: [
        "To operate requested features, information may be processed by Google APIs, the configured media hosting provider (Cloudinary), optional AI providers used for metadata generation (such as Groq or Gemini), email delivery providers, and payment providers when billing is enabled. Each provider processes information under its own terms and privacy practices.",
        "When you use an AI feature, the prompt and relevant text or metadata needed for that request may be sent to the configured AI provider. MyYTStudio does not send channel data to an AI provider unless it is needed for a feature you invoke.",
      ],
    },
    {
      title: "Storage, retention, and your choices",
      paragraphs: [
        "Account records and channel settings are stored so your workspace can operate. Uploaded and rendered media may be stored on the application server and, when configured, in Cloudinary. You can request deletion of your account data by contacting manishmatre@arionextech.in. We will delete covered data as soon as possible and within 7 calendar days of a request or Google authorization revocation. This deletion applies to MyYTStudio’s stored data; it does not delete content from YouTube. You can delete YouTube content through YouTube.",
        "You may revoke access to your Google Account at any time at Google Account Security. Some non-Google account records may be retained where required by law or for security, fraud prevention, or accounting, and backup copies may take longer to expire. We do not retain YouTube API data beyond the periods allowed by YouTube’s developer policies; where required, data is refreshed or deleted.",
      ],
    },
    {
      title: "Security and changes",
      paragraphs: [
        "We use access controls and encryption for sensitive credentials. No internet service can promise absolute security. We may update this policy as the service changes; the revised date will appear on this page.",
      ],
    },
  ],
  terms: [
    {
      title: "Using MyYTStudio",
      paragraphs: [
        "You must provide accurate account information, keep your sign-in credentials secure, and use only Google and social accounts that you are authorized to manage. You are responsible for actions taken in your workspace.",
        "When connecting a channel, you authorize MyYTStudio to perform the actions described in the Google consent screen and in the features you choose. You can disconnect a channel or revoke Google access at any time. Revocation may disable related features.",
      ],
    },
    {
      title: "Your content and publishing decisions",
      paragraphs: [
        "You retain responsibility for the videos, images, scripts, audio, metadata, and other materials you upload or publish. You must have the rights and permissions needed to use them and must follow applicable law and the terms of YouTube, Google, and any other platform you connect. The browser extension only queues items you select; YouTube API features are subject to the YouTube Terms of Service.",
        "You are responsible for reviewing generated titles, descriptions, tags, thumbnails, privacy settings, and schedules before publication. AI suggestions may be inaccurate. MyYTStudio does not guarantee views, reach, monetization, or uninterrupted publishing; platform APIs, quotas, permissions, and availability can affect results.",
      ],
    },
    {
      title: "Acceptable use",
      paragraphs: [
        "Do not use the service to violate another person’s rights, evade platform rules, distribute unlawful material, interfere with the service, or access another account without permission. We may suspend access to protect users, the service, or connected platforms when misuse or a security risk is detected.",
      ],
    },
    {
      title: "Plans, changes, and availability",
      paragraphs: [
        "Plan features, limits, and any applicable fees are shown in the service before purchase. Payment transactions are handled by the payment provider presented at checkout. We may update or discontinue features, with notice where reasonably practical.",
        "The service is provided as available. Publishing depends on third-party platforms and valid authorizations; a scheduled job may fail or be delayed if a platform, API quota, account permission, or network connection is unavailable.",
      ],
    },
    {
      title: "Contact",
      paragraphs: [
        "Questions about these terms can be sent to manishmatre@arionextech.in. These terms may be updated as the product changes; the revised date will appear on this page.",
      ],
    },
  ],
} as const;

function PublicHeader({ onNavigate }: PublicPageProps) {
  return (
    <header style={headerStyle}>
      <a href="/" onClick={(event) => { event.preventDefault(); onNavigate("/"); }} aria-label="MyYTStudio home" style={{ color: "inherit", textDecoration: "none" }}>
        <BrandLogo size={38} animate={false} showWordmark subtitle="YouTube creator workspace" />
      </a>
      <nav aria-label="Public pages" style={{ display: "flex", alignItems: "center", gap: 18, flexWrap: "wrap" }}>
        <a href="/privacy" onClick={(event) => { event.preventDefault(); onNavigate("/privacy"); }} style={quietLinkStyle}>Privacy</a>
        <a href="/terms" onClick={(event) => { event.preventDefault(); onNavigate("/terms"); }} style={quietLinkStyle}>Terms</a>
        <a href="/login" onClick={(event) => { event.preventDefault(); onNavigate("/login"); }} style={primaryLinkStyle}>Sign in</a>
      </nav>
    </header>
  );
}

function PublicFooter({ onNavigate }: PublicPageProps) {
  return (
    <footer style={{ borderTop: "1px solid rgba(148, 163, 184, .16)", padding: "22px clamp(20px, 5vw, 72px)", color: "#8E9BB5", fontSize: 13 }}>
      <div style={{ display: "flex", justifyContent: "space-between", gap: 14, flexWrap: "wrap" }}>
      <span>© {new Date().getFullYear()} MyYTStudio</span>
      <span style={{ display: "flex", gap: 18, flexWrap: "wrap" }}>
        <a href="/privacy" onClick={(event) => { event.preventDefault(); onNavigate("/privacy"); }} style={quietLinkStyle}>Privacy policy</a>
        <a href="/terms" onClick={(event) => { event.preventDefault(); onNavigate("/terms"); }} style={quietLinkStyle}>Terms of service</a>
      </span>
      </div>
    </footer>
  );
}

export const PublicHomePage: React.FC<PublicPageProps> = ({ appDomain, onNavigate }) => (
  <div style={shellStyle}>
    <PublicHeader onNavigate={onNavigate} />
    <main style={{ ...contentStyle, width: "min(1080px, calc(100% - 40px))" }}>
      <span style={{ color: "#79DDF4", textTransform: "uppercase", letterSpacing: ".16em", fontSize: 12, fontWeight: 700 }}>YouTube publishing workspace</span>
      <h1 style={{ ...titleStyle, maxWidth: 800 }}>Plan, publish, and manage your YouTube videos in one studio.</h1>
      <p style={{ ...bodyStyle, maxWidth: 760, fontSize: 18 }}>
        MyYTStudio helps creators organize video files, prepare publishing details, connect YouTube channels, and manage scheduled releases from one workspace.
      </p>
      <div style={{ display: "flex", gap: 12, flexWrap: "wrap", marginTop: 26 }}>
        <a href="/signup" onClick={(event) => { event.preventDefault(); onNavigate("/signup"); }} style={primaryLinkStyle}>Create an account</a>
        <a href="/login" onClick={(event) => { event.preventDefault(); onNavigate("/login"); }} style={{ ...primaryLinkStyle, background: "rgba(255,255,255,.06)", border: "1px solid rgba(148,163,184,.25)" }}>Sign in</a>
      </div>
      <div style={{ ...sectionStyle, display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: 18 }}>
        {[
          ["Connect channels", "Authorize the YouTube channels you choose and manage them from your workspace."],
          ["Prepare video details", "Organize uploads and review titles, descriptions, tags, thumbnails, and visibility."],
          ["Schedule and track", "Choose publishing times and follow job status and channel activity."],
        ].map(([heading, detail]) => (
          <article key={heading} style={{ padding: 22, borderRadius: 18, border: "1px solid rgba(148,163,184,.18)", background: "rgba(18,27,47,.72)" }}>
            <h2 style={{ margin: "0 0 10px", fontSize: 18 }}>{heading}</h2>
            <p style={{ ...bodyStyle, margin: 0, fontSize: 14 }}>{detail}</p>
          </article>
        ))}
      </div>
      <p style={{ ...bodyStyle, marginTop: 28, fontSize: 13 }}>
        By connecting YouTube, you authorize the specific access shown in Google’s consent screen. Read our <a href="/privacy" onClick={(event) => { event.preventDefault(); onNavigate("/privacy"); }} style={quietLinkStyle}>Privacy Policy</a> and <a href="/terms" onClick={(event) => { event.preventDefault(); onNavigate("/terms"); }} style={quietLinkStyle}>Terms of Service</a>. Contact: <a href="mailto:manishmatre@arionextech.in" style={quietLinkStyle}>manishmatre@arionextech.in</a>{appDomain ? ` · ${appDomain}` : ""}
      </p>
    </main>
    <PublicFooter onNavigate={onNavigate} />
  </div>
);

type LegalKind = "privacy" | "terms";

const LegalPage: React.FC<PublicPageProps & { kind: LegalKind }> = ({ kind, onNavigate }) => {
  const isPrivacy = kind === "privacy";
  const content = isPrivacy ? sections.privacy : sections.terms;
  return (
    <div style={shellStyle}>
      <PublicHeader onNavigate={onNavigate} />
      <main style={contentStyle}>
        <span style={{ color: "#79DDF4", textTransform: "uppercase", letterSpacing: ".16em", fontSize: 12, fontWeight: 700 }}>MyYTStudio · Legal</span>
        <h1 style={titleStyle}>{isPrivacy ? "Privacy Policy" : "Terms of Service"}</h1>
        <p style={{ ...bodyStyle, fontSize: 14 }}>Effective date: {effectiveDate}</p>
        <p style={bodyStyle}>
          {isPrivacy
            ? "This policy explains how MyYTStudio handles account information, connected Google and YouTube data, and content used by the service."
            : "These terms explain the conditions for using MyYTStudio, connecting channels, and managing content and publishing activity."}
        </p>
        {content.map((section) => (
          <section key={section.title} style={sectionStyle}>
            <h2 style={{ margin: "0 0 10px", color: "#F4F7FF", fontSize: 21 }}>{section.title}</h2>
            {section.paragraphs.map((paragraph) => <p key={paragraph} style={bodyStyle}>{paragraph}</p>)}
          </section>
        ))}
        <p style={{ ...bodyStyle, marginTop: 34, fontSize: 14 }}>
          Contact: <a href="mailto:manishmatre@arionextech.in" style={quietLinkStyle}>manishmatre@arionextech.in</a> · <a href="https://www.google.com/policies/privacy" target="_blank" rel="noreferrer" style={quietLinkStyle}>Google Privacy Policy</a> · <a href="https://security.google.com/settings/security/permissions" target="_blank" rel="noreferrer" style={quietLinkStyle}>Google Account Security</a> · <a href="https://www.youtube.com/t/terms" target="_blank" rel="noreferrer" style={quietLinkStyle}>YouTube Terms of Service</a> · <a href="/" onClick={(event) => { event.preventDefault(); onNavigate("/"); }} style={quietLinkStyle}>MyYTStudio home</a>
        </p>
      </main>
      <PublicFooter onNavigate={onNavigate} />
    </div>
  );
};

export const PrivacyPolicyPage: React.FC<PublicPageProps> = (props) => <LegalPage {...props} kind="privacy" />;
export const TermsOfServicePage: React.FC<PublicPageProps> = (props) => <LegalPage {...props} kind="terms" />;
