// The canonical leave experience is app/hrms/employee/leaves/page.tsx
// ("Leave Requests — Apply for leaves & regularization requests").
// This route previously rendered an older duplicate implementation
// ("Leave Application & History") that the bottom nav and More sheet
// link to — so users never saw the real page. Re-export the canonical
// page for both URLs.
export { default } from "../employee/leaves/page";
