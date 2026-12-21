import { useEffect } from 'react'

const sections = [
  {
    title: 'Information handled by the platform',
    content: <>
      <p>When you sign in with Google, the platform receives your Google account identifier, email address, name and basic profile information needed to authenticate your account.</p>
      <p>Depending on the features enabled for your account, the platform may also process your teacher profile and access permissions; monthly learning assignments and lesson submissions; uploaded evidence files or Google Drive links; MUC bookings and evaluation results; and activity records used to administer teacher development.</p>
      <p>Some self-learning features may use a check-in photo and device location when you choose to submit them. These details are used only to record the relevant learning activity.</p>
    </>,
  },
  {
    title: 'How information is used',
    content: <p>Information is used to sign you in, connect your Google account to an approved teacher profile, enforce role-based access, manage learning assignments and submissions, arrange and evaluate MUC sessions, keep operational records, and provide related notifications and calendar invitations.</p>,
  },
  {
    title: 'Google account data',
    content: <>
      <p>Google sign-in is used for authentication and uses basic account identity information. The sign-in flow does not request access to your Gmail messages, Google Drive files or personal calendar contents. If you submit a Google Drive link, the platform stores the link you provide; file access continues to follow the sharing permissions set in Google Drive.</p>
      <p>Where calendar invitations are enabled, event details and attendee email addresses may be processed through the Coordinator Teacher’s configured calendar integration. Teacher sign-in does not grant the platform access to a teacher’s mailbox or personal calendar.</p>
      <p>Google account data is used to provide the platform’s sign-in and account-linking functions. It is not used for advertising.</p>
    </>,
  },
  {
    title: 'Storage and sharing',
    content: <p>Platform records and submitted evidence are stored in the Koding Next configured Supabase services. Evidence files are held in private storage and access is limited by account permissions. Google provides sign-in and, when enabled, calendar services. Hosting and delivery are provided by Vercel. Information is available to the Coordinator Teacher for administration and to a teacher for that teacher’s own workspace, subject to the feature and access settings in effect.</p>,
  },
  {
    title: 'Retention and your choices',
    content: <p>Records are kept while needed to operate the teacher-development program, maintain assessment history and meet applicable organizational requirements. You may contact the Coordinator Teacher to request a correction or discuss how your information is handled. Sign out of the platform to end the current session.</p>,
  },
  {
    title: 'Security',
    content: <p>The platform uses authenticated access, role-based permissions and private evidence storage to protect information. No internet service can guarantee absolute security; report suspected account or data issues promptly to the contact below.</p>,
  },
  {
    title: 'Contact',
    content: <p>For questions or requests about your information, contact your Coordinator Teacher or email the Yogyakarta team at <a className="text-primary underline underline-offset-4" href="mailto:yogyakarta@kodingnext.com">yogyakarta@kodingnext.com</a>.</p>,
  },
]

export function PrivacyPolicy() {
  useEffect(() => {
    const originalTitle = document.title
    document.title = 'Privacy Policy · Koding Next Yogyakarta'
    return () => { document.title = originalTitle }
  }, [])

  return <main className="min-h-screen bg-background px-5 py-10 text-foreground sm:px-8 sm:py-16">
    <article className="mx-auto max-w-3xl">
      <a href="/" className="text-sm font-semibold text-primary underline-offset-4 hover:underline">Koding Next Yogyakarta</a>
      <header className="border-b border-border py-8">
        <p className="text-xs font-bold uppercase tracking-[.16em] text-muted-foreground">Teacher Management</p>
        <h1 className="mt-3 text-3xl font-bold tracking-tight sm:text-4xl">Privacy Policy</h1>
        <p className="mt-3 max-w-2xl text-base leading-7 text-muted-foreground">This notice explains how Koding Next Yogyakarta’s teacher-development workspace handles account and program information.</p>
        <p className="mt-4 text-sm text-muted-foreground">Effective date: December 18, 2026</p>
      </header>
      <div className="divide-y divide-border">
        {sections.map(({ title, content }, index) => <section key={title} className="py-6">
          <h2 className="text-lg font-semibold">{index + 1}. {title}</h2>
          <div className="mt-3 space-y-3 text-sm leading-7 text-muted-foreground">{content}</div>
        </section>)}
      </div>
      <footer className="mt-8 border-t border-border pt-5 text-xs text-muted-foreground">
        <a href="/" className="hover:text-foreground">Back to MUC Result</a>
        <span className="px-2" aria-hidden="true">·</span>
        Koding Next Yogyakarta
      </footer>
    </article>
  </main>
}
