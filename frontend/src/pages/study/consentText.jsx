// Participant-facing consent text, transcribed from the IRB drafts
// (panel-only recruitment per lab-project-docs/IRB/DECISIONS_2026-10-05.md):
//   lab-project-docs/IRB/EJ/submission_2026-09-28/EJ_Informed_Consent_2026-09-28.md
//   lab-project-docs/IRB/PD/submission_2026-09-28/PD_Informed_Consent_2026-09-28.md
// The IRB reviews screenshots of these screens, so the wording must match the
// drafts word for word. Edit the draft first, then mirror it here.
// The bracketed IRB-number placeholder stays visible until approval.

import { isPdExperiment } from './constants'

const PI_EMAIL = 'Phillip.Witt@uvu.edu'
const IRB_EMAIL = 'IRB@uvu.edu'

export const CONSENT_HEADER = 'Utah Valley University | Woodbury School of Business'

function Mail({ to }) {
  return <a href={`mailto:${to}`} className="underline">{to}</a>
}

function Field({ label, children }) {
  return (
    <p>
      <strong className="text-text-primary dark:text-gray-200">{label}:</strong> {children}
    </p>
  )
}

function OfficeOfResearch() {
  return (
    <Field label="Office of Research">
      You may contact the Utah Valley University Office of Research with questions, concerns, or complaints about the research or your rights as a research participant at 801-863-8000, extension 4900, or by email at <Mail to={IRB_EMAIL} />.
    </Field>
  )
}

// ----------------------------------------------------------------- EJ --

function EjConsentBody() {
  return (
    <>
      <Field label="Institutional Review Board (IRB) Approval">
        [CONFIRM: IRB number assigned by Cayuse, added after approval]
      </Field>
      <Field label="Principal Investigator">
        Phillip Witt, Associate Professor of Operations, Department of Strategic Management and Operations, Woodbury School of Business, Utah Valley University. Phone: 801-863-7327. Email: <Mail to={PI_EMAIL} />
      </Field>
      <Field label="Co-Investigators">
        Jared Williams, Parris Holden, Joseph White
      </Field>
      <Field label="Background">
        You are invited to take part in a research study about how people make decisions during short online tasks. Before you decide, please read the information below.
      </Field>
      <Field label="Eligibility">
        Adults 18 or older living in the United States who are approved Prolific members in good standing (or Qualtrics panel members in good standing, if Qualtrics Panels is used) and who take part on a laptop or desktop computer (phones and tablets cannot be used).
      </Field>
      <Field label="Purpose of Study">
        We are studying how people make choices and form judgments while completing simple tasks: a short game, a set of hypothetical job descriptions, or a short card-memory task. <strong>Some details about the structure of the task will be explained to you at the end of the session.</strong> Leaving some details until the end keeps your behavior during the task natural, and everything will be explained to you before you leave.
      </Field>
      <div>
        <Field label="Study Procedure">You will be assigned to one short task. You will:</Field>
        <ol className="list-decimal pl-6 mt-2 space-y-1">
          <li>Read the instructions (and complete a short practice round, if your task has one).</li>
          <li>Complete the task. It will be one of these: clicking virtual treasure chests in a game; reading three hypothetical job offers and answering questions about them, plus a short memory task; or watching a sequence of cards and answering questions and making bets with game points (no real money).</li>
          <li>Answer a few questions about yourself (such as age, gender, and education) and, for some tasks, about your experience. You may choose &quot;Prefer not to say&quot; for any background question except age.</li>
          <li>Read a written explanation of the study and receive a completion code, after which you are returned to Prolific (or Qualtrics).</li>
        </ol>
      </div>
      <p>
        The whole session takes about <strong>10 to 15 minutes</strong>. There is one session only and no follow-up. You must use a laptop or desktop computer; phones and tablets cannot be used.
      </p>
      <Field label="Compensation">
        You will receive <strong>$3.00</strong>, paid through Prolific (or Qualtrics, if you joined through a Qualtrics panel) when you <strong>complete the study</strong>. Completing the study means reaching the final page with your completion code. The amount is the same for everyone. It does not depend on how well you do, how long you keep going, or which task you are assigned. If your task lets you decide when to stop searching, stopping whenever you like is a normal way to finish and does <strong>not</strong> reduce your payment. If you close the browser before reaching the end, you have not completed the study, and payment follows Prolific&apos;s (or Qualtrics&apos;) rules for partial or returned submissions. The research team does not handle your payment or see your name. Coins or points earned inside the task have no value and are not converted to money or prizes.
      </Field>
      <Field label="Risks">
        The risks are minimal, no greater than those of everyday computer use. You may feel mildly bored or frustrated during the task, or your hand may tire from clicking. There may also be risks that are not currently foreseeable. You may stop at any time.
      </Field>
      <Field label="Benefits">
        If you complete the study, you will receive the payment described above and a written explanation of the research at the end. Your participation will also help researchers understand why people keep trying after rewards stop.
      </Field>
      <Field label="Alternative Procedures">
        If you do not wish to take part, simply close this page or click &quot;Decline.&quot; Your standing with Prolific (or your Qualtrics panel) is not affected by this choice.
      </Field>
      <Field label="Confidentiality">
        Your responses are confidential. We do not collect your name or email address. Your responses are stored under a random participant code. Prolific (or Qualtrics) passes us your platform ID (not your name) so that we can approve your payment and handle any withdrawal request; we store it apart from your responses and delete it once your payment is complete and the 7-day withdrawal window has closed. Your IP address is not stored with your responses. Prolific (or Qualtrics) keeps your account information under its own privacy policy. Data are kept on password-protected, access-restricted storage for 5 years after the study is completed and then permanently deleted, and may be used by the research team in future research during that time. All reports present only combined, group-level results.
      </Field>
      <Field label="Person to Contact">
        If you have questions about the research, contact the Principal Investigator, Phillip Witt, at 801-863-7327 or <Mail to={PI_EMAIL} />.
      </Field>
      <OfficeOfResearch />
      <Field label="Voluntary Participation">
        Participation is voluntary. You may decline, or stop at any time by closing your browser tab, without penalty. Payment requires reaching the end of the study. <strong>If you change your mind after finishing,</strong> you may withdraw your data for <strong>7 days</strong> after completion by emailing <Mail to={PI_EMAIL} /> with your participant code or your platform ID; you keep your payment, because you completed the study. After 7 days your data may already be in combined analysis files and cannot be removed.
      </Field>
      <Field label="Costs to Subject">
        There are no costs to take part.
      </Field>
      <Field label="Consent">
        Checking the box below and clicking &quot;I agree, start the task&quot; is your consent to take part. By doing so, you confirm that you are 18 years of age or older, that you live in the United States, that you have read this information, and that you agree to take part. You may save or print this page for your records.
      </Field>
    </>
  )
}

// ----------------------------------------------------------------- PD --

function PdConsentBody() {
  return (
    <>
      <Field label="Title of Study">
        Decision-Making in Repeated Business Interactions
      </Field>
      <Field label="Institutional Review Board (IRB) Approval">
        [CONFIRM: IRB number]
      </Field>
      <p>
        <strong className="text-text-primary dark:text-gray-200">Principal Investigator:</strong> Phillip Witt, Associate Professor of Operations. <strong>Department:</strong> Strategic Management and Operations, Woodbury School of Business, Utah Valley University. <strong>Address:</strong> 800 W. University Parkway, Orem, UT 84058. <strong>Phone:</strong> 801-863-7327. <strong>Email:</strong> <Mail to={PI_EMAIL} />
      </p>
      <Field label="Background">
        You are being invited to participate in a research study about how people make decisions in repeated interactions. Before you decide whether to participate, it is important that you understand the purpose of the research and what it involves. Please read the following information carefully and feel free to ask any questions. Who can participate: US adults 18 or older who are approved Prolific (or Qualtrics panel) members in good standing and take part on a laptop or desktop computer (not a phone or tablet).
      </Field>
      <Field label="Purpose of Study">
        This study examines how people make choices when they interact with the same partner over and over, and how earlier rounds shape later decisions.
      </Field>
      <div>
        <Field label="Study Procedure">
          The study takes place entirely online in one session, on the research team&apos;s study website.
        </Field>
        <ul className="list-disc pl-6 mt-2 space-y-1">
          <li>You will answer a few background questions (age, gender, race/ethnicity, education, and native language). Every question except age has a &quot;Prefer not to say&quot; option.</li>
          <li>You will read a short, made-up business scenario and then play a series of short strategy games with a partner named Chris. In each round, you and Chris each choose to &quot;stay silent&quot; or &quot;testify&quot;, and your outcome depends on both choices.</li>
          <li>Some details of the game will not be described fully until the end of the session. By agreeing below, you agree to learn these details at the end. Everything will be fully explained on a debriefing page right after the game.</li>
          <li>The study takes 10 to 25 minutes, depending on the version of the game you are assigned. There are no follow-up sessions.</li>
        </ul>
      </div>
      <div className="space-y-2">
        <Field label="Compensation">
          You will be paid through Prolific (or Qualtrics, if you joined through a Qualtrics panel). The research team never handles your payment or your identity.
        </Field>
        <ul className="list-disc pl-6 space-y-1">
          <li><strong>Base payment:</strong> $6.00, the same for everyone who completes the study.</li>
          <li><strong>Bonus:</strong> from $0 to $5, depending on the decisions made in the game. Your bonus equals $5 x (3 minus your average years of &quot;sentence&quot; per round) / 3, rounded up to the nearest $0.25, so the fewer average years per round you receive, the larger your bonus. Because your sentence in each round depends on both your choice and Chris&apos;s choice, your bonus depends on both. The same formula is used for every participant. The bonus is paid through the platform&apos;s bonus feature within 7 days of completion.</li>
          <li><strong>Total:</strong> between $6 and $11. You will see your base, bonus, and total on the screen at the end of the game.</li>
        </ul>
        <p>
          Payment is for completing the study, which means reaching the end of the study (the background questions, all games, and the debriefing page), because an unfinished session cannot be used. If you complete the study, you will be paid whether or not your responses are included in the final analysis and whether or not you later withdraw your data. If you stop before the end, partial or returned submissions follow the platform&apos;s rules.
        </p>
      </div>
      <Field label="Risks">
        The risks of this study are minimal, and we do not anticipate any risks beyond those encountered in day-to-day life. Some people may find the repeated rounds tedious or may be disappointed by the size of their bonus. There may be risks that are not anticipated, but every effort will be made to minimize them. You may decline to answer any background question and may stop at any time.
      </Field>
      <Field label="Benefits">
        Beyond payment, there is no direct benefit to you for participating. The explanation at the end of the session may be interesting to you, and your participation will contribute to a broader understanding of how people make decisions in repeated interactions.
      </Field>
      <Field label="Alternative Procedures">
        If you do not wish to participate, you may simply close this page or select &quot;Decline&quot;.
      </Field>
      <Field label="Confidentiality">
        Your participation is confidential. We do not collect your name, email address, or other contact information. Your game answers are stored under a random participant code. The platform passes us your platform ID (for example, your Prolific ID), which we use only to approve your payment and pay your bonus; it is stored apart from your answers and removed from our analysis files after payment is approved. Your IP address is not stored with your responses. Prolific (or Qualtrics), not the research team, holds your account information under its own privacy policy. Any reports or publications from this study will present only combined, de-identified results. De-identified responses may be used in future analyses by the research team. Research data are kept for 5 years after the study is completed and then permanently deleted.
      </Field>
      <Field label="Person to Contact">
        If you have any questions about the research, please contact the researcher, Dr. Phillip Witt, at 801-863-7327 or <Mail to={PI_EMAIL} />.
      </Field>
      <OfficeOfResearch />
      <Field label="Voluntary Participation">
        Participation is voluntary. You may choose to stop at any time by closing your browser tab. Payment requires completing the study (the background questions, all games, and the debriefing page); if you stop early, your partial answers are deleted, and partial or returned submissions follow the platform&apos;s rules. After you complete the study, you may withdraw your data for 7 days by emailing Dr. Witt at <Mail to={PI_EMAIL} /> with the participant code shown on the debriefing page or your platform ID. After 7 days, your data may already be in combined (aggregate) files and may not be removable. Withdrawing your data after completing the study does not affect your payment.
      </Field>
      <Field label="Costs to Subject">
        There are no costs associated with participation.
      </Field>
      <Field label="Consent">
        Checking the box &quot;I am at least 18 years old and I agree to participate&quot; and continuing means that you consent to participate in this study as explained above, including learning some details of the game at the end of the session. You may save or print this page for your records.
      </Field>
    </>
  )
}

// ------------------------------------------------------------ exports --

export function consentTitleFor(experiment) {
  return isPdExperiment(experiment)
    ? { title: 'Decision-Making in Repeated Business Interactions' }
    : { title: 'Decision-Making in Short Online Tasks' }
}

// Check-box label, verbatim from each draft (the PD draft quotes it without
// "in this study").
export function consentCheckboxLabel(experiment) {
  return isPdExperiment(experiment)
    ? 'I am at least 18 years old and I agree to participate'
    : 'I am at least 18 years old and I agree to participate in this study.'
}

export function ConsentText({ experiment }) {
  return isPdExperiment(experiment) ? <PdConsentBody /> : <EjConsentBody />
}

// Note under the Agree/Decline buttons. Only the EJ draft has one.
export function ConsentFooterNote({ experiment }) {
  if (isPdExperiment(experiment)) return null
  return (
    <p className="mt-4 text-xs italic text-text-secondary dark:text-gray-400">
      Clicking &quot;Decline&quot; ends the session and no data are saved.
    </p>
  )
}
