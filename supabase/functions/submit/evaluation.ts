/*
 * Board evaluation: the forms and their rules. Pure, so they can be tested
 * without a database. The pages draw their questions from these definitions,
 * so a wording change here changes the form and the dashboard together.
 *
 * Source: "Resala AUC evaluation form" and "Resala AUC presidential team
 * feedback form", 23 December 2026.
 */

export class EvalError extends Error {}

export const CYCLE = "2026-fall";
export const MEETING_MINUTES = 45;
/** A member can't book a meeting that starts sooner than this. */
export const BOOKING_LEAD_MINUTES = 120;
export const DECISIONS = ["Undecided", "Continue in position", "Continue under probation", "Move to another position", "Not continuing"];
export const EVALUATORS = ["President", "Vice President"];

export type Answers = Record<string, string | string[]>;
export type Question = {
  id: string;
  label: string;
  type: "scale" | "score" | "number" | "choice" | "multi" | "short" | "long";
  options?: string[];
  optional?: boolean;
  hint?: string;
  /** Required only once this score question has a real score. */
  neededByScore?: string;
};
export type Section = {
  id: string;
  title: string;
  intro?: string;
  /** What each score means, 4 down to 1. */
  levels?: string[];
  /** Skipped when A7 is "No". */
  leadersOnly?: boolean;
  questions: Question[];
};

export const NOT_SEEN = "Not enough seen";
const OFTEN = ["Rarely", "Sometimes", "Often", "Almost always", NOT_SEEN];
const SKILL = ["Needs a lot of work", "Developing", "Good", "Strong", NOT_SEEN];
const SCORES = ["4", "3", "2", "1", NOT_SEEN];

const often = (id: string, label: string): Question => ({ id, label, type: "scale", options: OFTEN });
const skill = (id: string, label: string): Question => ({ id, label, type: "scale", options: SKILL });
const long = (id: string, label: string, extra: Partial<Question> = {}): Question => ({ id, label, type: "long", ...extra });

/** Every aspect ends the same way: a score, an example behind it, a comment. */
function closing(n: number, from: number, name: string): Question[] {
  return [
    { id: `${n}.${from}`, label: `${name} score`, type: "score", options: SCORES },
    long(`${n}.${from + 1}`, "What is one real example behind this score?", { neededByScore: `${n}.${from}`, hint: "Name the event or task." }),
    long(`${n}.${from + 2}`, `What else would you say about their ${name.toLowerCase()}?`, { optional: true })
  ];
}

export const EVALUATION: Section[] = [
  {
    id: "A", title: "About the person",
    questions: [
      { id: "A4", label: "Who is filling this form?", type: "choice", options: EVALUATORS, hint: "The other one reviews it." },
      { id: "A5", label: "How often did you work with them this semester?", type: "choice", options: ["Every week", "A few times a month", "Once a month or less"] },
      long("A6", "What were the main tasks and events they were given?"),
      { id: "A7", label: "Did they lead other people this semester?", type: "choice", options: ["Yes", "No"], hint: "No skips the Leadership section." }
    ]
  },
  {
    id: "1", title: "Ownership",
    levels: [
      "Finishes without reminders, spots problems early and brings solutions",
      "Finishes on time and reports problems, with an occasional reminder",
      "Finishes only when chased, or reports problems late",
      "Drops tasks or goes silent, and someone else has to finish them"
    ],
    questions: [
      often("1.1", "They finished their tasks by the agreed deadline"),
      often("1.2", "They finished their tasks without being reminded"),
      often("1.3", "They reported problems before the work was affected"),
      often("1.4", "They started useful work without being asked"),
      ...closing(1, 5, "Ownership")
    ]
  },
  {
    id: "2", title: "Commitment",
    intro: "Take the first three from the attendance records, not from memory.",
    levels: [
      "Goes past the letter’s minimums and stays reliable in busy periods",
      "Meets the minimums, and gives a clear excuse when absent",
      "Falls below one minimum, or disappears in busy periods",
      "Falls below the minimums repeatedly without a clear excuse"
    ],
    questions: [
      { id: "2.1", label: "How many events did they attend per month on average?", type: "number", hint: "Letter: at least 4" },
      { id: "2.2", label: "How many reflection meetings did they miss without a clear excuse?", type: "number", hint: "Letter: no more than 2 a semester" },
      { id: "2.3", label: "How many required bonding events did they miss without a genuine emergency?", type: "number" },
      often("2.4", "They replied in time on the official channels"),
      often("2.5", "They delivered their Resala work during busy periods"),
      ...closing(2, 6, "Commitment")
    ]
  },
  {
    id: "3", title: "Self-awareness",
    levels: [
      "Knows their limits, speaks up early and improves without being pushed",
      "Admits mistakes and improves after feedback",
      "Accepts feedback but repeats the same issue",
      "Denies problems or blames others"
    ],
    questions: [
      often("3.1", "They told us when they had too much work"),
      often("3.2", "They asked when a task or deadline was unclear"),
      often("3.3", "They admitted their own mistakes"),
      often("3.4", "They changed something after getting feedback"),
      ...closing(3, 5, "Self-awareness")
    ]
  },
  {
    id: "4", title: "Attitude",
    levels: [
      "Lifts the people around them, even under pressure",
      "Respectful and easy to work with",
      "Fine on normal days, difficult under pressure or criticism",
      "Their behaviour made people uncomfortable or hurt the team"
    ],
    questions: [
      often("4.1", "They spoke respectfully, including in disagreements"),
      often("4.2", "They stayed calm when plans changed"),
      often("4.3", "They listened to opinions different from theirs"),
      often("4.4", "People could go to them easily with a question or problem"),
      ...closing(4, 5, "Attitude")
    ]
  },
  {
    id: "5", title: "Skills",
    levels: [
      "Does the role very well and can teach others",
      "Does the role well with normal guidance",
      "Needs close guidance on main parts of the role",
      "Can’t yet do the main parts of the role, even with guidance"
    ],
    questions: [
      skill("5.1", "Communication"),
      skill("5.2", "Organizing tasks and deadlines"),
      skill("5.3", "Solving problems"),
      skill("5.4", "Coordinating with other committees"),
      skill("5.5", "The skills specific to their role (Part Two of their letter)"),
      { id: "5.6", label: "How did their skills change this semester?", type: "choice", options: ["Got weaker", "Stayed the same", "Improved a little", "Improved a lot", NOT_SEEN] },
      ...closing(5, 7, "Skills")
    ]
  },
  {
    id: "6", title: "Leadership", leadersOnly: true,
    levels: [
      "Their members grew and took real responsibility",
      "Their members knew what to do and got support",
      "Instructions or follow-up were often missing",
      "Their members were left alone, or treated unfairly"
    ],
    questions: [
      often("6.1", "They gave clear instructions and deadlines"),
      often("6.2", "They shared real responsibility with their members"),
      often("6.3", "They followed up before the deadline"),
      often("6.4", "They helped members who were stuck"),
      often("6.5", "They handled conflicts fairly"),
      ...closing(6, 6, "Leadership")
    ]
  },
  {
    id: "7", title: "Results",
    intro: "Judge this against what they were given in Part A, not against people who had bigger tasks.",
    levels: [
      "Delivered more than was asked, with a clear effect on the event or committee",
      "Delivered what was asked at the expected standard",
      "Delivered part of it, or others had to fix it",
      "Delivered little of what they were given"
    ],
    questions: [
      long("7.1", "What did they deliver this semester?", { hint: "Add numbers where you have them." }),
      { id: "7.2", label: "Did anything outside their control limit their results?", type: "multi", options: ["Few tasks given", "Late information", "Little support from leadership", "Budget", "Other", "Nothing"] },
      ...closing(7, 3, "Results")
    ]
  },
  {
    id: "C", title: "Final evaluation",
    intro: "The first five and the last one feed the person’s report. The rest are for the Presidential Team’s discussion only.",
    questions: [
      long("C1", "What was their biggest contribution?"),
      { id: "C2", label: "What is their main strength?", type: "short" },
      long("C3", "What did they do that deserves recognition but may have gone unnoticed?", { optional: true }),
      { id: "C4", label: "What is the main thing they should improve?", type: "short" },
      long("C5", "What is one clear action they can take to improve it?"),
      { id: "C6", label: "Would you give them the same position again?", type: "choice", options: ["Yes", "Yes with conditions", "No", "Not sure"] },
      long("C7", "Why?"),
      { id: "C8", label: "How many official warnings do they have?", type: "choice", options: ["0", "1", "2"] },
      { id: "C9", label: "What decision do you recommend?", type: "choice", options: ["Continue in an equivalent role", "Probation with an action plan", "Downgrade", "Not continuing (feedback only)", "Not sure yet"] },
      { id: "C10", label: "Is there a serious behaviour concern the Presidential Team should discuss privately?", type: "choice", options: ["Yes", "No"], hint: "If Yes, don’t write the details in this form." },
      long("C11", "What message do you want to give them, in your own words?")
    ]
  }
];

const aspects = EVALUATION.filter((s) => s.levels);
/** Aspect name -> the id of its score question, for comparing with the self-evaluation. */
export const ASPECTS = aspects.map((s) => ({ id: s.id, title: s.title, scoreId: s.questions.find((q) => q.type === "score")!.id }));

export const SELF_EVALUATION: Section[] = [
  ...aspects.map((s): Section => ({
    id: `S2.${s.id}`, title: s.title, levels: s.levels,
    questions: [{
      id: `S2.${s.id}`, label: `How would you score yourself on ${s.title.toLowerCase()}?`, type: "score",
      options: s.leadersOnly ? ["4", "3", "2", "1", "I didn’t lead anyone"] : ["4", "3", "2", "1"]
    }]
  })),
  {
    id: "S", title: "In your own words",
    questions: [
      long("S3", "What work are you most proud of this semester?"),
      long("S4", "What would you do differently?"),
      long("S5", "What made your work harder, including anything from leadership?", { optional: true }),
      { id: "S6", label: "What would you like to do next semester?", type: "choice", options: ["Same role", "Different role", "Different committee", "Not continuing", "Not sure yet"] },
      long("S7", "Is there anything else you want to tell us?", { optional: true })
    ]
  }
];

/**
 * The President and Vice President, from "Title:Name:email, Title:Name:email".
 * They have no committee, so the Team Board can't add them; where this setting
 * names them it wins over the roster, and they are the ones invited to meetings.
 */
export function withHosts<P extends { email: string; name: string; committee: string; role: string; tier: string }>(roster: P[], setting: string) {
  const hosts = setting.split(",").map((part) => part.split(":").map((v) => v.trim())).filter((p) => p.length === 3 && p[2])
    .map(([role, name, email]) => ({ role, name, email: email.toLowerCase(), committee: "Presidential Team", tier: "presidential" as const }));
  if (!hosts.length) return roster;
  return [...hosts, ...roster.filter((p) => !hosts.some((h) => h.email === p.email) && !(p.tier === "presidential" && isHostRole(p.role)))];
}
export const isHostRole = (role: string) => /^(vice[\s-]*)?president$/i.test(role);

/* ---------- Anonymous feedback about the Presidential Team ---------- */

export const FEEDBACK_SUBJECTS = [
  { id: "youssef", name: "Youssef", fullName: "Youssef Al Aref", role: "President" },
  { id: "rawan", name: "Rawan", fullName: "Rawan", role: "Vice President" },
  { id: "ammar", name: "Ammar", fullName: "Ammar", role: "Treasurer" }
];
export const FEEDBACK_NOT_SEEN = "I haven’t seen enough to say";
export const FEEDBACK_NOT_WORKED = "I haven’t worked with them enough to say";
const FREQUENCY = ["Rarely", "Sometimes", "Often", "Almost always", FEEDBACK_NOT_SEEN];
const rows = (prefix: string, labels: string[]): Question[] =>
  labels.map((label, i) => ({ id: `${prefix}.${i + 1}`, label, type: "scale", options: FREQUENCY }));

/** The same questions for each of the three; {name} is filled in by the page. */
export const FEEDBACK: Section[] = [
  { id: "1", title: "Ownership", questions: rows("1", ["Does what they promised us", "Takes responsibility when their own decision goes wrong", "Steps in when a problem is too big for us to solve"]) },
  { id: "2", title: "Self-awareness and commitment", questions: rows("2", ["Is available when we need them", "Shows up to our events and meetings", "Admits when they are wrong", "Changes something after we give them feedback"]) },
  { id: "3", title: "Attitude", questions: rows("3", ["Speaks to us with respect, even when unhappy with our work", "Listens to opinions different from theirs", "Treats everyone in the team fairly"]) },
  { id: "4", title: "Skills", questions: rows("4", ["Explains clearly what they need from us", "Gives us enough time before a deadline", "Gives us feedback that helps us improve"]) },
  {
    id: "5", title: "Overall", intro: "A short reason or example is enough. Leave out any detail that would show who you are.",
    questions: [
      { id: "5", label: "How comfortable do you feel telling {name} about a problem or disagreeing with them?", type: "choice", options: ["Very uncomfortable", "Uncomfortable", "Neither", "Comfortable", "Very comfortable", FEEDBACK_NOT_WORKED] },
      { id: "5b", label: "What makes you feel this way?", type: "short" },
      long("6", "What does {name} do well that they should keep doing, and how does it help you or the team?"),
      long("7", "What should {name} change or improve, and why?", { hint: "Write as many things as you like." }),
      long("8", "Is there any message you want to give {name}, and what is the reason behind it?", { optional: true })
    ]
  }
];

/* ---------- Checking answers ---------- */

const LIMIT = { short: 300, long: 5000 };
const text = (value: unknown) => String(value ?? "").trim();

/**
 * Keeps only known questions with legal values. With `final`, every required
 * question must be answered; `label` names the form part in the message.
 */
export function cleanAnswers(sections: Section[], input: unknown, final: boolean, label = ""): Answers {
  const raw = (input && typeof input === "object" && !Array.isArray(input) ? input : {}) as Record<string, unknown>;
  const out: Answers = {};
  const where = label ? `${label}: ` : "";
  for (const section of sections) {
    if (section.leadersOnly && raw.A7 === "No") continue;
    for (const q of section.questions) {
      const value = raw[q.id];
      if (q.type === "multi") {
        const picked = Array.isArray(value) ? [...new Set(value.map(text).filter(Boolean))] : [];
        if (picked.some((v) => !q.options!.includes(v))) throw new EvalError(`${where}choose from the listed options for “${q.label}”`);
        if (picked.includes("Nothing") && picked.length > 1) throw new EvalError(`${where}“Nothing” can’t be chosen with another answer for “${q.label}”`);
        if (picked.length) out[q.id] = picked;
      } else {
        const v = text(value);
        if (v) {
          if (q.options && !q.options.includes(v)) throw new EvalError(`${where}choose one of the listed options for “${q.label}”`);
          if (q.type === "number" && (!/^\d{1,3}(\.\d{1,2})?$/.test(v))) throw new EvalError(`${where}write a number for “${q.label}”`);
          const max = q.type === "short" ? LIMIT.short : LIMIT.long;
          if (v.length > max) throw new EvalError(`${where}the answer to “${q.label}” is too long (${max} characters at most)`);
          out[q.id] = v;
        }
      }
      if (!final || out[q.id] !== undefined || q.optional) continue;
      // "Not enough seen" never needs an example.
      if (q.neededByScore && (!out[q.neededByScore] || out[q.neededByScore] === NOT_SEEN)) continue;
      throw new EvalError(`${where}please answer “${q.label}” (${section.title})`);
    }
  }
  return out;
}

/** All three people, every required question. Returns subject id -> answers. */
export function cleanFeedback(input: unknown): Record<string, Answers> {
  const raw = (input && typeof input === "object" ? input : {}) as Record<string, Record<string, unknown>>;
  const out: Record<string, Answers> = {};
  for (const subject of FEEDBACK_SUBJECTS) {
    const own = raw[subject.id];
    // Someone who hasn't worked with this person has nothing to write about them.
    const skipWriting = own?.["5"] === FEEDBACK_NOT_WORKED;
    const sections = FEEDBACK.map((s) => ({
      ...s,
      questions: s.questions.map((q) => ({
        ...q,
        label: q.label.replaceAll("{name}", subject.name),
        optional: q.optional || (skipWriting && (q.type === "short" || q.type === "long"))
      }))
    }));
    out[subject.id] = cleanAnswers(sections, own, true, subject.name);
  }
  return out;
}

const shuffled = <T>(list: T[]): T[] => {
  const copy = [...list];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = crypto.getRandomValues(new Uint32Array(1))[0] % (i + 1);
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
};

/**
 * Totals per question and written answers in a random order, so nobody can
 * line one person's answers up across questions. Raw submissions never leave
 * the server.
 */
export function summarizeFeedback(submissions: Array<Record<string, Answers>>) {
  return FEEDBACK_SUBJECTS.map((subject) => {
    const mine = submissions.map((s) => s[subject.id] ?? {});
    return {
      ...subject,
      sections: FEEDBACK.map((section) => ({
        title: section.title,
        questions: section.questions.map((q) => {
          const values = mine.map((a) => a[q.id]).filter((v): v is string => typeof v === "string" && v !== "");
          return {
            label: q.label.replaceAll("{name}", subject.name),
            counts: q.options ? q.options.map((option) => ({ option, count: values.filter((v) => v === option).length })) : null,
            written: q.options ? null : shuffled(values)
          };
        })
      }))
    };
  });
}
