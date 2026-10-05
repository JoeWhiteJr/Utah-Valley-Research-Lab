// Participant-facing debrief text, transcribed from the IRB drafts
// (panel-only recruitment per lab-project-docs/IRB/DECISIONS_2026-10-05.md):
//   lab-project-docs/IRB/EJ/submission_2026-09-28/EJ_Debrief_2026-09-28.md
//   lab-project-docs/IRB/PD/submission_2026-09-28/PD_Debrief_2026-09-28.md
// The IRB reviews screenshots of these screens, so the wording must match the
// drafts word for word. Edit the draft first, then mirror it here.

import { isPdExperiment } from './constants'

const PI_EMAIL = 'Phillip.Witt@uvu.edu'
const IRB_EMAIL = 'IRB@uvu.edu'
const DISTRESS_LINE = 'If anything in this study caused you distress, please contact your own health care provider, or in the US call or text 988 (Suicide and Crisis Lifeline).'

export const DEBRIEF_HEADER = 'Utah Valley University | Woodbury School of Business'

function Mail({ to }) {
  return <a href={`mailto:${to}`} className="underline">{to}</a>
}

function Section({ title, children }) {
  return (
    <section className="space-y-2">
      <h2 className="font-semibold text-base text-text-primary dark:text-gray-200">{title}</h2>
      {children}
    </section>
  )
}

function Bullets({ children }) {
  return <ul className="list-disc pl-6 space-y-1">{children}</ul>
}

// ----------------------------------------------------------------- PD --

// Condition strings look like "Low 50% Alternating" (see
// backend/src/research-studies/prisoners-dilemma.js). The draft labels the
// schedules (a)/(b)/(c) and the stakes framing serious/minor.
const PD_SCHEDULE_LABELS = {
  Cooperate: '(a), Chris stayed silent every round',
  Alternating: '(b), Chris alternated between staying silent and testifying every round',
  Static: '(c), Chris stayed silent for the first 4 rounds and testified for the last 4 rounds of each game',
}
const PD_STAKES_LABELS = { High: 'serious', Low: 'minor' }

export function describePdVersion(condition) {
  const match = /^(Low|High) \d+% (Cooperate|Alternating|Static)$/.exec(condition || '')
  if (!match) return null
  const [, stakes, schedule] = match
  return `Schedule ${PD_SCHEDULE_LABELS[schedule]}. Scenario version: ${PD_STAKES_LABELS[stakes]}.`
}

function PdDebriefBody({ condition, participantCode }) {
  const version = describePdVersion(condition)
  return (
    <>
      <p>
        Thank you for taking part. Your answers have been saved. <strong>By reaching this page you have completed the study</strong>, so you will be paid. This page explains what the study was really about, including some details we could not tell you at the start.
      </p>

      <Section title="What the study is about">
        <p>
          We are studying <strong>why people keep cooperating after a partner stops cooperating</strong>, and whether the answer depends on the <em>pattern</em> of the partner&apos;s earlier behavior. Two scientific explanations make different predictions:
        </p>
        <Bullets>
          <li><strong>Learning from sequences</strong> (Capaldi&apos;s sequential theory): people learn from the order of past successes and disappointments. A partner who switched back and forth should teach people to &quot;wait it out&quot;, so they keep cooperating longer.</li>
          <li><strong>Judging the partner</strong> (partner-type inference): people form a belief about what kind of partner they have. A partner who always cooperated should seem trustworthy, so people keep giving them the benefit of the doubt.</li>
        </Bullets>
        <p>
          An earlier study at Utah Valley University found that the partner&apos;s pattern matters a great deal, but it could not clearly tell these two explanations apart. This study repeats it with more participants and with real payment tied to decisions.
        </p>
      </Section>

      <Section title="What we did not tell you at the start">
        <ol className="list-decimal pl-6 space-y-1">
          <li><strong>Chris was a computer program, not a person.</strong> Chris&apos;s choices followed a fixed pattern that was set before you started. They did not respond to your choices, and no one else was playing at the same time. The &quot;interview rooms&quot; were part of the made-up scenario.</li>
          <li><strong>The final long game was set in advance.</strong> In the final 30-round game, Chris testified in every round for every participant. What we measure is how many times people kept choosing &quot;stay silent&quot; in that game.</li>
          <li><strong>The purpose was described only in general terms</strong>, because knowing the purpose could change how people play.</li>
        </ol>
        <p>
          We did not tell you these things beforehand because the study depends on people responding naturally to their partner&apos;s behavior. If participants knew the partner was scripted, or that the final game was all &quot;testify&quot;, their choices would reflect that knowledge rather than what they had learned from the earlier games. The same approach was used in the earlier study.
        </p>
      </Section>

      <Section title="Your version of the game">
        <p>
          Participants were randomly assigned to one version. In the training games, Chris either (a) stayed silent every round, (b) alternated between staying silent and testifying every round, or (c) stayed silent for the first 4 rounds and testified for the last 4 rounds of each game. The business scenario was also described as either serious or minor; the payoff numbers were the same either way, and the scenario was entirely made up.
        </p>
        <p>
          <strong>Your version:</strong>{' '}
          {version || '[the study website shows your schedule, (a), (b), or (c), and your scenario version, serious or minor]'}
        </p>
      </Section>

      <Section title="About your payment">
        <p>
          You will receive the $6.00 base payment through the platform after you return to it with your completion code. Your bonus was calculated with the same formula used for every participant: $5 x (3 minus your average years per round) / 3, rounded up to the nearest $0.25, from $0 to $5. It is paid through the platform&apos;s bonus feature within 7 days. Because Chris&apos;s choices were pre-set, part of your bonus reflected the version you were assigned rather than only your own choices.
        </p>
      </Section>

      <Section title="Your data and your choices">
        <Bullets>
          <li>Your answers are confidential. They are stored under a random participant code, without your name or email. Your platform ID is used only to pay you; it is stored apart from your answers and removed from our analysis files after payment is approved.</li>
          <li>
            <strong>If you would like your data removed</strong> now that you know the full purpose, email Dr. Phillip Witt (<Mail to={PI_EMAIL} />) within 7 days with your participant code,{' '}
            <strong className="font-mono select-all">{participantCode || '[the study website shows your participant code here]'}</strong>, or your platform ID. Your answers will be deleted and never analyzed. After 7 days, your data may already be in combined (aggregate) files. <strong>Because you have already completed the study, withdrawing does not affect your payment.</strong>
          </li>
        </Bullets>
        <p>
          <strong>Please do not share details of the game with anyone</strong>, because others may take part later. If they know how it works, their answers will not be useful.
        </p>
      </Section>

      <Section title="Questions or concerns">
        <Bullets>
          <li>Research team: Dr. Phillip Witt, Principal Investigator, <Mail to={PI_EMAIL} />, 801-863-7327</li>
          <li>You may contact the Utah Valley University Office of Research with questions, concerns, or complaints about the research or your rights as a research participant at 801-863-8000, extension 4900, or by email at <Mail to={IRB_EMAIL} />.</li>
          <li>{DISTRESS_LINE}</li>
        </Bullets>
      </Section>

      <p>Thank you again for your help with this research.</p>
    </>
  )
}

// ----------------------------------------------------------------- EJ --
function EjTaskA() {
  return (
    <Section title="Task A: Digital Treasure Hunt">
      <p>You were randomly assigned to one of four versions:</p>
      <Bullets>
        <li><strong>Baseline:</strong> rewards in random order; 3 clicks to open every chest.</li>
        <li><strong>High effort:</strong> rewards in random order; 10 clicks to open each chest that held a reward (tests Festinger).</li>
        <li><strong>Nothing-then-reward pattern:</strong> empty and reward chests strictly alternated, starting with an empty chest; 3 clicks per chest (tests Capaldi).</li>
        <li><strong>Reward-then-nothing pattern:</strong> the reverse order; 3 clicks per chest (a comparison for the pattern version).</li>
      </Bullets>
      <p>
        In the first phase, every version gave out the same total reward, so the versions differed only in effort or in order.
      </p>
      <h3 className="font-semibold text-text-primary dark:text-gray-200 pt-2">What we did not tell you at the start</h3>
      <p>
        The consent page said some details would be explained at the end. Here is what we left out:
      </p>
      <p>
        <strong>Every chest in the second phase (the &quot;new area&quot;) was empty.</strong> No matter how long you kept clicking, no chest in that phase could contain any coins. The number of chests you opened before stopping is our main measure of persistence. Whenever you chose to stop, you completed the study, and when you stopped had no effect on your payment.
      </p>
      <p>
        <strong>Why we did this:</strong> if you had known the later chests were empty, you would have stopped right away, and we could not have compared the four versions. This step was reviewed by the UVU Institutional Review Board and was used only because there was no other way to measure this behavior. The coins in the game had no value, so you did not lose anything. <strong>How long you kept going says nothing about you personally;</strong> people stop at very different points for many reasons, and we study averages across hundreds of people.
      </p>
    </Section>
  )
}

function EjTaskB() {
  return (
    <Section title="Task B: Career Choice Survey">
      <p>
        You compared three hypothetical job offers with the same salary ($70,000) and the same number of recognition spotlights per year (12). They differed only in how recognition was given: every month automatically (Company A), every month after about 4 hours of extra work (Company B, testing Festinger), or on a schedule alternating with quiet months (Company C, testing Capaldi). Festinger predicts the longest intended stay at Company B after the program ends; Capaldi predicts Company C. The memory task and questionnaires measured what they appeared to measure. <strong>This task used no deception.</strong>
      </p>
    </Section>
  )
}

function EjTaskC() {
  return (
    <Section title="Task C: Pattern Memory Challenge">
      <p>
        You were randomly assigned to one of two versions. In the <strong>pattern</strong> version, the cards strictly alternated BLANK then ACE. In the <strong>random</strong> version, the same number of each card appeared in shuffled order. Capaldi&apos;s theory predicts that people who saw the pattern will expect an ACE after a BLANK and bet that way more often. The game points had no value. <strong>This task used no deception.</strong>
      </p>
    </Section>
  )
}

// The draft shows only the task section for the experiment the participant
// completed. Unknown experiment (should not happen) falls back to all three
// so nothing is silently hidden.
const EJ_TASK_SECTIONS = {
  treasure_hunt: [EjTaskA],
  career_choice: [EjTaskB],
  pattern_memory: [EjTaskC],
}

function EjDebriefBody({ experiment }) {
  const taskSections = EJ_TASK_SECTIONS[experiment] || [EjTaskA, EjTaskB, EjTaskC]
  return (
    <>
      <p>
        Before you receive your completion code, please read this page. It explains what the study was really about, what we did not tell you at the start, and why.
      </p>

      <Section title="What we were studying">
        <p>
          We are testing two well-known psychological theories about <strong>why people keep trying after rewards stop.</strong>
        </p>
        <p>
          <strong>Theory 1: Effort justification (Festinger, 1957).</strong> When people work hard for something, they tend to value it more, because it feels uncomfortable to think &quot;I worked hard for something that was not worth it.&quot; This theory predicts that people who put in <strong>more effort</strong> while earning rewards will keep going longer after the rewards stop, and will value what they earned more.
        </p>
        <p>
          <strong>Theory 2: Sequential learning (Capaldi, 1967).</strong> What matters is not effort but the <strong>order</strong> of rewards. If &quot;nothing&quot; reliably comes right before &quot;reward,&quot; people learn that a miss signals a reward is coming next, so they keep trying after a miss. This theory predicts that people who experienced a <strong>nothing-then-reward pattern</strong> will keep going longer, whatever the effort.
        </p>
        <p>
          The two theories make different predictions. Our key test compares a high-effort group with a nothing-then-reward pattern group. If the high-effort group keeps going at least as long, that favors Festinger; if the pattern group keeps going longer, that favors Capaldi. Each person was randomly assigned to one task and one version of it.
        </p>
      </Section>

      {taskSections.map((TaskSection, index) => <TaskSection key={index} />)}

      <Section title="Your data and your choices">
        <Bullets>
          <li>Your responses are confidential. They are stored under a random participant code, with no name or email address. Your platform ID is stored apart from your responses, used only to approve your payment, and removed from our data after payment is approved.</li>
          <li><strong>If you would like to withdraw your data,</strong> email <Mail to={PI_EMAIL} /> within <strong>7 days</strong> with your participant code (shown on the next screen) or your platform ID. You do not need to give a reason. By reaching this page you have completed the study, so withdrawing your data does not change your payment. After 7 days, your data may already be in combined analysis files and cannot be removed.</li>
          <li>Combined results will be posted on the lab website when published.</li>
        </Bullets>
      </Section>

      <Section title="Questions or concerns">
        <Bullets>
          <li><strong>About the research:</strong> Dr. Phillip Witt, Principal Investigator, <Mail to={PI_EMAIL} />, 801-863-7327.</li>
          <li><strong>Questions, concerns, or complaints about the research or your rights as a research participant:</strong> Utah Valley University Office of Research, 801-863-8000, extension 4900, <Mail to={IRB_EMAIL} />.</li>
        </Bullets>
      </Section>

      <Section title="If anything about the task bothered you">
        <p>{DISTRESS_LINE}</p>
      </Section>

      <Section title="Selected references">
        <Bullets>
          <li>Capaldi, E. J. (1967). A sequential hypothesis of instrumental learning. In K. W. Spence &amp; J. T. Spence (Eds.), <em>The psychology of learning and motivation</em> (Vol. 1, pp. 67-156). Academic Press.</li>
          <li>Festinger, L. (1957). <em>A theory of cognitive dissonance</em>. Stanford University Press.</li>
          <li>Festinger, L., &amp; Carlsmith, J. M. (1959). Cognitive consequences of forced compliance. <em>Journal of Abnormal and Social Psychology, 58</em>(2), 203-210.</li>
        </Bullets>
      </Section>

      <p>
        <strong>Please do not tell other people how the study works.</strong> Knowing what to expect would change how they respond. Thank you for your discretion.
      </p>
      <p><strong>Thank you again for your participation!</strong></p>
    </>
  )
}

// ------------------------------------------------------------ exports --

export function debriefTitleFor(experiment) {
  return isPdExperiment(experiment)
    ? {
      heading: 'Debriefing',
      subtitle: 'Decision-Making in Repeated Business Interactions',
      continueLabel: 'Continue',
    }
    : {
      heading: 'Thank You for Participating',
      subtitle: 'A Study of Decision-Making in Short Online Tasks',
      continueLabel: 'Continue: get my completion code and return to Prolific',
    }
}

export function DebriefText({ experiment, condition, participantCode }) {
  if (isPdExperiment(experiment)) {
    return <PdDebriefBody condition={condition} participantCode={participantCode} />
  }
  return <EjDebriefBody experiment={experiment} />
}
