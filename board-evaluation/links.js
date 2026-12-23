/* Every page on the site, for the dashboard's Links tab. Add new pages here.
   Paths are relative to the site root. */
export const LINKS = [
  { title: "Dashboards", note: "For the team. Most need a sign-in.", pages: [
    ["Board evaluation", "board-evaluation", "Profiles, meetings, decisions and feedback on us"],
    ["Board continuity", "board-continuity-dashboard", "Who wants to stay on the Board, and their reflections"],
    ["Team match", "team-match-dashboard", "Who works best with whom"],
    ["Event reports", "event-reports-dashboard", "Every committee's report on every event"],
    ["Sponsorship", "sponsorship", "Companies, events and drafts"],
    ["Team Board", "team", "Everyone in the team, their roles and emails"],
    ["Recruitment admin", "recruitment", "Applicants of the heads cycle"],
    ["Committee portal", "committee", "Directors review their head applicants"],
    ["Committee members portal", "committee-members", "Committees review their member applicants"],
    ["First admin dashboard", "admin", "Applications and Board onboarding from the first cycle"]
  ] },
  { title: "Forms for the Board", note: "Send these to Directors, Vice-Directors and Heads.", pages: [
    ["Meeting booking and self-evaluation", "board-meeting", "Choose a 45-minute time and fill in the self-evaluation"],
    ["Feedback for the Presidential Team", "presidential-feedback", "Anonymous, one link for everyone"],
    ["Board continuity", "board-continuity", "End-of-semester reflection and plans"],
    ["Team match", "team-match", "Top five people to work with"],
    ["Event reports", "event-reports", "Directors write their committee's report"],
    ["Board onboarding", "onboarding", "Checklist for new Board members"],
    ["Heads onboarding", "heads-onboarding", "Checklist for newly accepted heads"]
  ] },
  { title: "Recruitment and public pages", note: "Anyone can open these.", pages: [
    ["Home page", "", "The recruitment landing page"],
    ["Heads application", "join", "Apply as a head"],
    ["Member application", "member-recruitment", "Apply as a member"],
    ["Task submission", "tasks", "Applicants hand in their task"],
    ["Egypt vs Australia registration", "world-cup", "World Cup event"]
  ] },
  { title: "Head role guides", note: "What each committee's heads do.", pages: [
    ["All role guides", "guides", "How to choose a head role"],
    ["Branding / Media", "guides/branding-media", ""],
    ["Children’s Day", "guides/children-day-director", ""],
    ["HR", "guides/hr", ""],
    ["Initiatives", "guides/initiatives-director", ""],
    ["Operations", "guides/operations", ""],
    ["PR / Fundraising", "guides/pr-fundraising", ""],
    ["Tech Team", "guides/tech-director", ""],
    ["Visits", "guides/visits", ""]
  ] }
];
