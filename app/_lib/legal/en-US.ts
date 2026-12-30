import type { LegalDocuments } from "../legal-documents.mts";

export default {
  terms: {
    summary: "You can submit projects from level 1. Credit creators, check redistribution rights and allow time for review. Back up your world before trying a download.",
    sections: {
      scope: [
        "Scope and acceptance",
        "These terms cover browsing, creating an account, sharing files and taking part in the {site} community. Read them together with the Privacy Policy before registering or submitting work.",
        "By using these features you agree to follow these terms and the rules shown for each feature. If you disagree, stop using the affected service. Only act on behalf of a team if you have its permission.",
      ],
      account: [
        "Accounts and security",
        "Use an email address you control and complete verification when prompted. You may also sign in or link an identity through a supported OAuth provider. Check which account is active before you approve a link.",
        "You must be eligible to use the service where you live. Get a parent’s or guardian’s permission where required. You are responsible for activity you authorize. Keep passwords and verification codes private and report unexpected sign-ins promptly.",
      ],
      content: [
        "Your work and external sources",
        "You keep the rights you hold in mods, modpacks, plugins, maps, resource packs, shaders, data packs, add-ons, server listings, skins, tutorials, discussions and comments. Get permission for every file, image and translation you include.",
        "You grant us a non-exclusive, royalty-free license to store, host, display and index your submissions and deliver authorized downloads for the service. Other users may reuse your work only as its license or the law permits.",
        "An import from Modrinth or CurseForge does not grant redistribution rights. Preserve author credits, source links, license notices and any required source code. If the license permits links only, link to the original instead of uploading a copy.",
      ],
      conduct: [
        "Community rules and moderation",
        "Do not distribute malware, trojans, stolen credentials or pirated game copies. Harassment, impersonation, exposure of private information, spam, unauthorized scraping and attempts to bypass rate limits or access controls are prohibited.",
        "Moderators may inspect submissions, request corrections, quarantine files or remove content. Under the default rules, new projects enter review and become public only after approval. Report suspicious downloads without reposting them.",
      ],
      levels: [
        "Levels, quotas and virtual items",
        "The default track runs from Lv.1 at 0 XP to Lv.30 at 8,500 XP. Check-ins and community tasks can earn XP. Storage, draft retention and translation quotas vary by level. A higher level never guarantees approval.",
        "XP, points and shop items are for use on the site and have no cash value or guaranteed exchange rate. Do not farm rewards with bots, duplicate accounts or sham activity. We may reverse abusive gains and adjust rewards, quotas or item availability.",
      ],
      copyright: [
        "Copyright and Minecraft",
        "{site} is an independent community platform. It is not an official Minecraft product and is neither approved by nor associated with Mojang or Microsoft.",
        "Respect the Minecraft EULA, its usage guidelines and each creator’s rights. For infringement or DMCA reports, identify the original work and disputed URL through the feedback link below. Ask for a private channel to provide contact details, a signature, proof of authority and good-faith and accuracy statements. You may also contest a mistaken removal.",
      ],
      enforcement: [
        "Availability and account action",
        "Maintenance, security incidents and feature updates may interrupt access or change how a tool works. Keep your own copies of project files and drafts.",
        "We may restrict uploads, suspend accounts temporarily or impose a permanent ban for serious or repeated abuse. To appeal, give administrators the decision reference, relevant context and any evidence of a mistake. We will review the circumstances.",
      ],
      liability: [
        "Downloads and liability",
        "Community content is provided as is. We cannot guarantee that a mod, server or external link is safe, compatible or always available. Verify the publisher, game version, loader and dependencies before installing.",
        "Third parties run their own services. To the extent permitted by law, we limit liability for indirect losses from third-party content or interruptions. Nothing here limits rights or liability that the law protects from exclusion.",
      ],
      contact: [
        "Changes and contact",
        "We will publish revisions here with a new date and version, and flag significant changes through site notices. Changes apply from the stated date. We will seek renewed agreement where required.",
        "Use the issue tracker for general questions or reports. See About for information on reaching site administrators. Include the relevant page and version, and keep private evidence out of public posts.",
      ],
    },
  },
  privacy: {
    summary: "Your profile and published work can be seen by others. Check logs before sharing, choose which accounts to link and request a copy or deletion of your data through site administrators.",
    sections: {
      scope: [
        "What this policy covers",
        "This policy explains how {site} collects, uses, stores and protects personal information when you browse, register, contribute or contact us. Some technical data is needed even when you browse without an account.",
        "Separate services, such as a linked server or download site, apply their own privacy policies. Check those policies before sending information to them.",
      ],
      collection: [
        "Information we collect",
        "Registration may include your username, email, password hash, language, time zone and optional country or region. With OAuth we receive the provider’s account identifier and any profile fields you authorize.",
        "We process your posts, comments, drafts, messages, uploaded icons, skins and files, and sanitized logs you choose to share. A crash log can still reveal a local username, server address or file path.",
        "Session identifiers, request times, error records and hashed IP or device identifiers help us detect abuse and enforce rate limits. Hashing reduces exposure but may still allow related requests to be linked.",
      ],
      purposes: [
        "How we use information",
        "We authenticate sessions, secure accounts and send transactional emails such as verification codes. Reports, file details and request patterns help moderators review content, investigate misuse and diagnose operational problems.",
        "We index published work for search and use language choices and follows to personalize results. When you request an AI translation, we process the selected text and target language. Remove secrets before sending text for translation.",
      ],
      storage: [
        "Cookies and saved drafts",
        "Essential cookies keep you signed in. A language cookie and browser storage remember preferences such as your theme. Blocking these can sign you out or reset preferences.",
        "Editors may autosave drafts on your device and, when signed in, on the server. Removing local browser data may erase unsynced work. It does not delete a server copy. On a shared device, sign out and remove local drafts after saving your work.",
      ],
      sharing: [
        "Sharing and service providers",
        "{site} does not sell personal data.",
        "Your public name, avatar and published contributions may appear in search results. We restrict private diagnostics and account records to people who need them for support, security or legal duties.",
        "Object storage (OSS) hosts uploaded media and SMTP services deliver account email. The OAuth provider you choose handles sign-in. A translation API may receive text when you request AI translation. We limit each transfer to the data needed for that task and may disclose records when legally required.",
      ],
      retention: [
        "Security and retention",
        "We use salted password hashes, encrypt sensitive configuration secrets and automatically redact recognized sensitive fields in shared logs. Redaction can miss details. Review the preview before sharing and withdraw exposed credentials immediately.",
        "Under the default track, server drafts are retained for 30 days at Lv.1 and up to 365 days at Lv.30. Check the expiry in your editor. Local copies may remain until you remove them or clear browser storage.",
        "We retain account data while it is needed to provide the service. After deletion or expiry, we remove or anonymize data unless a dispute, security investigation or legal duty requires limited retention. Backup copies expire on their own rotation.",
      ],
      controls: [
        "Your choices and rights",
        "In account settings you can change your profile, avatar and country or region, and link or unlink supported OAuth accounts. Keep a working sign-in method. You can edit or delete your own comments and content where controls allow, or ask for help with locked versions.",
        "Ask administrators for access, correction, a data export or account deletion. We may verify account ownership before acting and explain any limits. You can withdraw optional consent for future processing. Copies already downloaded by others may remain outside our control.",
      ],
      minors: [
        "Protecting minors",
        "If you are a minor, read this policy with a parent or guardian. Where guardian consent is required, obtain it before sharing personal information. In mainland China this includes children under 14.",
        "Never post a child’s school, home address or contact details in a profile or log. Guardians can request a review or removal through the contact options below without naming the child publicly.",
      ],
      contact: [
        "Policy changes and contact",
        "We update the version and effective date here and announce material changes on the site. If a new use requires your consent, we will ask before starting it.",
        "For privacy requests, use the issue tracker to ask for a private follow-up or consult About to reach the administrators. Describe the request without posting your email, credentials, identity documents or unredacted logs.",
      ],
    },
  },
} satisfies LegalDocuments;
