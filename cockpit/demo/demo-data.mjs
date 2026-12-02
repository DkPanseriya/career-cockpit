// The made-up search behind demo.mjs. Days are counted back from "today" (a number) or
// forward ("+3"). Every person, company and event here is invented; every link is on an
// example.test host.
//
// Whose search: a robotics and perception software engineer in Munich, about four years in,
// looking across Germany, Austria and Switzerland for perception, sensor fusion, SLAM,
// embedded ML and data-engine roles. Two months in.

// The ten job states of career-ops 1.40.0, in its states.yml layout (shortened alias lists).
export const STATES_YAML = `# Job states, in career-ops' templates/states.yml layout (demo copy).
states:
  - id: evaluated
    label: Evaluated
    aliases: [evaluar, hold]
    dashboard_group: evaluated
  - id: applied
    label: Applied
    aliases: [sent, aplicado]
    dashboard_group: applied
  - id: responded
    label: Responded
    aliases: [respondido]
    dashboard_group: responded
  - id: assessment
    label: Assessment
    aliases: [screening, "online assessment"]
    dashboard_group: assessment
  - id: interview
    label: Interview
    aliases: [entrevista]
    dashboard_group: interview
  - id: offer
    label: Offer
    aliases: [oferta]
    dashboard_group: offer
    terminal: true
  - id: rejected
    label: Rejected
    aliases: [rechazado]
    dashboard_group: rejected
    terminal: true
  - id: discarded
    label: Discarded
    aliases: [descartado, lapsed]
    dashboard_group: discarded
    terminal: true
  - id: skip
    label: SKIP
    aliases: [skip, monitor]
    dashboard_group: skip
    terminal: true
  - id: hired
    label: Hired
    aliases: [accepted]
    dashboard_group: hired
    terminal: true
`;

const MUC = 'Munich';
const STR = 'Stuttgart';
const BER = 'Berlin';
const HAM = 'Hamburg';
const ZRH = 'Zurich';
const VIE = 'Vienna';
const AGENCY = 'Pellmark Talent';

// `date` = the day the row was added (career-ops' evaluation). `pin` = a follow-up pin
// [day, set on]. Rows 15 and 19 were imported from a list: no score, no ledger line.
export const JOBS = [
  { num: 1, date: 40, company: 'Nordkai Autonomy', role: 'Perception Engineer', score: 4.4, status: 'Interview', notes: 'Second round booked: system design on the fusion stack', location: `${HAM}, hybrid` },
  { num: 2, date: 38, company: 'Havelgrund Sensorik', role: 'Sensor Fusion Engineer, Radar', score: 4.1, status: 'Applied', notes: 'Applied through the careers page; radar plus camera', location: STR, pin: ['+3', 4] },
  { num: 3, date: 35, company: 'Tallowfield Robotics', via: AGENCY, role: 'Computer Vision Engineer (contract to permanent)', score: 3.6, status: 'Rejected', notes: 'Agency role, closed after the screening call', location: MUC },
  { num: 4, date: 33, company: 'Marschland Mobility', role: 'Localisation Engineer', score: 3.9, status: 'Rejected', notes: 'Wanted lidar-only mapping; my maps are camera and radar', location: BER },
  { num: 5, date: 4, company: 'Fernlicht Robotics', role: 'Perception Engineer', score: 4.3, status: 'Applied', notes: 'From Jonas Reuter\'s hiring post; applied after the connection note', location: MUC, pin: ['+4', 3] },
  { num: 6, date: 29, company: 'Morandt Automation', role: 'Robotics Software Engineer, Welding Cells', score: 3.2, status: 'SKIP', notes: 'Mostly PLC programming, little perception', location: STR },
  { num: 7, date: 28, company: 'Vellacor Dynamics', role: 'Sensor Fusion Engineer', score: 4.0, status: 'Assessment', notes: 'Take-home: multi-object tracking on a recorded drive, due Friday', location: ZRH },
  { num: 8, date: 66, company: 'Thallweiss Systems', role: 'Computer Vision Engineer, Rail Inspection', score: 3.8, status: 'Applied', notes: 'No answer since the application', location: VIE },
  { num: 9, date: 26, company: 'Juniqo Robotics', role: 'Robotics Perception Engineer', score: 4.6, status: 'Offer', notes: 'Offer in writing; answer by Friday next week', location: BER },
  { num: 10, date: 58, company: 'Brisanto Mobility', role: 'ADAS Perception Engineer', score: 4.2, status: 'Rejected', notes: 'Rejected after the final round; they took someone with series-production experience', location: STR },
  { num: 11, date: 25, company: 'Skaldern Robotics', role: 'ML Engineer, Underwater Perception', score: 3.4, status: 'Discarded', notes: 'Posting closed before I applied', location: HAM },
  { num: 12, date: 24, company: 'Kestrova Labs', role: 'Embedded ML Engineer', score: 4.2, status: 'Applied', notes: 'Referral from a former colleague', location: MUC, pin: [3, 10] },
  { num: 13, date: 22, company: 'Zirvelo Simulation', role: 'Simulation Engineer, Sensor Models', score: 3.4, status: 'Evaluated', notes: 'Marked applied by mistake, undone', location: MUC, pin: [2, 9] },
  { num: 14, date: 21, company: 'Lumarik AI', role: 'MLOps Engineer, Perception Data', score: 4.5, status: 'Evaluated', notes: 'Strong fit: dataset tooling plus training pipelines', location: 'Remote, Germany' },
  { num: 15, date: 6, company: 'Noventhal Robotics', role: 'SLAM Engineer', score: null, status: 'Applied', notes: 'imported from career-cockpit.csv; applied on their site; Vienna', location: '' },
  { num: 16, date: 19, company: 'Lumarik AI', role: 'Data Engine Engineer', score: 3.0, status: 'Rejected', notes: 'Mostly labelling-tool front end', location: BER },
  { num: 17, date: 18, company: 'Nordkai Autonomy', role: 'Localisation Engineer', score: 3.9, status: 'Applied', notes: 'Second Nordkai role, same hiring manager', location: HAM, pin: ['+2', 5] },
  { num: 18, date: 16, company: 'Morandt Automation', role: 'Machine Vision Engineer, Quality Inspection', score: 2.8, status: 'SKIP', notes: 'Shift support on the line, on site only', location: STR },
  { num: 19, date: 1, company: 'Havelgrund Sensorik', role: 'Perception Software Engineer', score: null, status: 'Applied', notes: 'imported from career-cockpit.csv; saved by the extension; Stuttgart', location: '' },
  { num: 20, date: 12, company: 'Brisanto Mobility', role: 'Sensor Calibration Engineer', score: 4.0, status: 'Applied', notes: 'Applied with the calibration-tool write-up', location: STR, pin: ['+6', 1] },
  { num: 21, date: 10, company: 'Thallweiss Systems', role: 'Robotics Software Engineer (ROS 2)', score: 3.4, status: 'Evaluated', notes: 'Good team, but relocation to Vienna is a question', location: VIE },
  { num: 22, date: 8, company: 'Marschland Mobility', role: 'Perception Engineer, Shuttles', score: 4.1, status: 'Applied', notes: 'Applied with the tracking project linked', location: BER, pin: ['+5', 2] },
  { num: 23, date: 6, company: 'Tallowfield Robotics', role: 'Perception Engineer, Camera and Radar', score: 4.7, status: 'Evaluated', notes: 'Best fit this month', location: MUC },
  { num: 24, date: 4, company: 'Kestrova Labs', role: 'Edge AI Engineer', score: 3.3, status: 'Discarded', notes: 'Role filled internally', location: MUC },
  { num: 25, date: 2, company: 'Skaldern Robotics', role: 'Sensor Fusion Engineer', score: 4.0, status: 'Responded', notes: 'They want a call this week', location: HAM },
  { num: 26, date: 36, company: 'Vellacor Dynamics', role: 'Robotics Software Engineer, Navigation', score: 3.8, status: 'Rejected', notes: 'Form rejection after two weeks', location: ZRH },
  { num: 27, date: 34, company: 'Juniqo Robotics', role: 'Computer Vision Engineer, Picking', score: 3.9, status: 'Rejected', notes: 'Recruiter screen went well; they wanted grasp planning', location: BER },
  { num: 28, date: 31, company: 'Brisanto Mobility', role: 'Perception Test Engineer', score: 3.1, status: 'Rejected', notes: 'Test benches more than perception', location: STR },
  { num: 29, date: 27, company: 'Noventhal Robotics', role: 'ML Engineer, Perception', score: 4.1, status: 'Rejected', notes: 'Rejected after the coding test; feedback: more C++ depth', location: VIE },
  { num: 30, date: 30, company: 'Zirvelo Simulation', role: 'Sensor Simulation Engineer, Radar', score: 3.4, status: 'Discarded', notes: 'Hiring freeze, posting withdrawn', location: MUC },
  { num: 31, date: 23, company: 'Kestrova Labs', role: 'Perception Engineer, Drones', score: 4.3, status: 'Interview', notes: 'First technical round done; on-site loop next', location: MUC },
  { num: 32, date: 20, company: 'Morandt Automation', role: 'Computer Vision Engineer, Bin Picking', score: 3.3, status: 'Evaluated', notes: 'Interesting, but the stack is closed and on site five days', location: STR },
  { num: 33, date: 17, company: 'Skaldern Robotics', role: 'Robotics Software Engineer, Autonomy Stack', score: 3.7, status: 'Applied', notes: 'Applied with the short CV', location: HAM },
  { num: 34, date: 15, company: 'Juniqo Robotics', role: 'SLAM Engineer', score: 4.0, status: 'Applied', notes: 'Visual-inertial odometry; asked about map maintenance', location: BER, pin: ['+1', 6] },
  { num: 35, date: 14, company: 'Thallweiss Systems', role: 'Embedded Software Engineer, Vision', score: 3.3, status: 'Evaluated', notes: 'More firmware than vision', location: VIE },
  { num: 36, date: 13, company: 'Brisanto Mobility', via: AGENCY, role: 'Perception Engineer, Parking Functions', score: 3.8, status: 'Applied', notes: 'Through the agency; they forward to the hiring team', location: STR, pin: ['+8', 5] },
  { num: 37, date: 11, company: 'Lumarik AI', role: 'Computer Vision Engineer, Data Curation', score: 3.9, status: 'Applied', notes: 'Remote; dataset-search tooling', location: 'Remote, Germany' },
  { num: 38, date: 9, company: 'Nordkai Autonomy', role: 'Sensor Fusion Engineer, Harbour Vehicles', score: 4.2, status: 'Responded', notes: 'Recruiter asked for two time slots', location: HAM },
  { num: 39, date: 7, company: 'Zirvelo Simulation', role: 'Simulation Engineer, Synthetic Data', score: 3.9, status: 'Evaluated', notes: 'Synthetic camera data for perception training', location: `${MUC}, hybrid` },
  { num: 40, date: 7, company: 'Fernlicht Robotics', role: 'Robotics Software Engineer, Manipulation', score: 3.4, status: 'Evaluated', notes: 'Same company as the perception role; apply to one only', location: MUC },
  { num: 41, date: 5, company: 'Vellacor Dynamics', role: 'ML Engineer, Perception Models', score: 3.9, status: 'Applied', notes: 'Second Vellacor role, a different team', location: ZRH },
  { num: 42, date: 5, company: 'Noventhal Robotics', role: 'Computer Vision Engineer', score: 3.2, status: 'SKIP', notes: 'A working-student post, not full time', location: VIE },
  { num: 43, date: 3, company: 'Havelgrund Sensorik', role: 'Radar Perception Engineer', score: 3.9, status: 'Applied', notes: 'Applied with the radar-tracking notes attached', location: STR },
  { num: 44, date: 3, company: 'Skaldern Robotics', role: 'Perception Engineer, Sonar', score: 3.4, status: 'Evaluated', notes: 'Sonar is new to me', location: HAM },
  { num: 45, date: 1, company: 'Juniqo Robotics', role: 'MLOps Engineer', score: 3.2, status: 'Evaluated', notes: 'Fresh from the scan', location: BER },
];

// status-log.tsv lines: [row, days ago, from, to, note]. Rows 15 and 19 were imported: no line.
// demo.mjs writes them oldest first.
const E = 'Evaluated';
const A = 'Applied';
export const LEDGER = [
  [1, 34, E, A], [1, 20, A, 'Interview'],
  [2, 20, E, A],
  [3, 33, E, A], [3, 20, A, 'Rejected'],
  [4, 30, E, A], [4, 12, A, 'Responded'], [4, 8, 'Responded', 'Rejected'],
  [5, 3, E, A],
  [7, 24, E, A], [7, 6, A, 'Assessment'],
  [8, 65, E, A],
  [9, 24, E, A], [9, 15, A, 'Interview'], [9, 3, 'Interview', 'Offer'],
  [10, 57, E, A], [10, 50, A, 'Interview'], [10, 40, 'Interview', 'Rejected'],
  [12, 10, E, A],
  [13, 9, E, A], [13, 9, '-', '-', 'undo Evaluated → Applied'],
  [16, 17, E, A], [16, 8, A, 'Rejected'],
  [17, 5, E, A],
  [20, 11, E, A],
  [22, 2, E, A],
  [25, 2, E, A], [25, 0, A, 'Responded'],
  [26, 33, E, A], [26, 21, A, 'Rejected'],
  [27, 32, E, A], [27, 25, A, 'Responded'], [27, 18, 'Responded', 'Rejected'],
  [28, 29, E, A], [28, 14, A, 'Rejected'],
  [29, 25, E, A], [29, 18, A, 'Assessment'], [29, 9, 'Assessment', 'Rejected'],
  [31, 21, E, A], [31, 14, A, 'Responded'], [31, 5, 'Responded', 'Interview'],
  [33, 15, E, A],
  [34, 13, E, A],
  [36, 12, E, A],
  [37, 9, E, A],
  [38, 8, E, A], [38, 1, A, 'Responded'],
  [41, 4, E, A],
  [43, 1, E, A],
];

// Every demo link is on an example.test host: a made-up name on a real site could be a real person.
const li = (slug) => `https://people.example.test/${slug}`;
export const PHD_POST = 'https://jobs.example.test/tu-nordhafen/phd-radar-camera-fusion';
export const JONAS_POST = 'https://people.example.test/jonas-reuter/posts/fernlicht-hiring-perception-engineer';
export const PEOPLE = [
  { name: 'Jonas Reuter', role: 'Head of Perception', company: 'Fernlicht Robotics', link: JONAS_POST, brief: 'briefs/fernlicht-robotics.md', why: 'Posted himself that he is hiring a perception engineer in Munich', next_step: 'Follow-up message', next_date: 0, draft: 'drafts/P1-jonas-reuter.md', item: 'c1', added: 4, status: 'In process', notes: [[3, 'started (Connection note to Jonas)']] },
  { name: 'Mira Albers', role: 'Technical Recruiter', company: 'Nordkai Autonomy', link: li('mira-albers-demo'), why: 'Runs the Perception Engineer process in Hamburg', next_step: 'Second round, system design', next_date: '+2', draft: '', item: '', added: 36, status: 'Conversation', notes: [[34, 'sent'], [27, 'replied'], [20, 'status Conversation']] },
  { name: 'Tobias Hennig', role: 'Team Lead Perception', company: 'Tallowfield Robotics', link: li('tobias-hennig-demo'), why: 'Leads the team behind the camera and radar role', next_step: 'Connection note', draft: '', item: '', added: 5, status: 'Drafted', notes: [] },
  { name: 'Leonie Brandt', role: 'Engineering Manager, Localisation', company: 'Marschland Mobility', link: li('leonie-brandt-demo'), why: 'Manages the mapping and localisation team in Berlin', next_step: 'Call about the shuttle perception role', next_date: '+6', draft: '', item: '', added: 40, status: 'Conversation', notes: [[35, 'sent'], [30, 'replied'], [29, 'status Conversation']] },
  { name: 'Ole Petersen', role: 'Talent Partner', company: 'Havelgrund Sensorik', link: li('ole-petersen-demo'), why: 'Recruits for the radar and fusion teams', next_step: '', next_date: '', draft: '', item: '', added: 22, status: 'Dormant', notes: [[20, 'sent'], [13, 'followed up'], [6, 'followed up'], [2, 'closed: No reply']] },
  { name: 'Sanna Kruse', role: 'CTO and co-founder', company: 'Vellacor Dynamics', link: li('sanna-kruse-demo'), why: 'Answered the note about the sensor fusion role herself', next_step: 'Call about the take-home and the team', next_date: '+3', draft: '', item: '', added: 15, status: 'Meeting', notes: [[12, 'sent'], [4, 'replied: happy to talk after the take-home'], [3, 'status Meeting']] },
  { name: 'Henrike Vogt', role: 'Robotics Lead', company: 'Thallweiss Systems', link: li('henrike-vogt-demo'), why: 'Runs the ROS 2 team in Vienna', next_step: '', next_date: '', draft: '', item: '', added: 37, status: 'In process', notes: [[35, 'sent']] },
  { name: 'Elif Marwede', role: 'Technical Recruiter', company: 'Kestrova Labs', link: li('elif-marwede-demo'), why: 'Runs the drone perception process', next_step: 'Send two dates for the on-site loop', next_date: 0, draft: '', item: '', added: 21, status: 'Replied', notes: [[9, 'sent'], [1, 'replied: please send two dates for the on-site loop']] },
  { name: 'Ruben Taschner', role: 'Staff Engineer, SLAM', company: 'Juniqo Robotics', link: li('ruben-taschner-demo'), why: 'Wrote the team\'s post on map maintenance; worth a note once the SLAM application is in', next_step: '', next_date: '', draft: '', item: '', added: 6, status: 'Identified', notes: [] },
  { name: 'Annika Wolters', role: 'Hiring Manager, Perception', company: 'Brisanto Mobility', link: li('annika-wolters-demo'), why: 'Hiring manager of the ADAS role', next_step: '', next_date: '', draft: '', item: '', added: 55, status: 'Closed', notes: [[52, 'sent'], [46, 'replied'], [38, 'closed: Role filled']] },
  { name: 'Matteo Grisoni', role: 'Lead MLOps Engineer', company: 'Lumarik AI', link: li('matteo-grisoni-demo'), why: 'Would be the lead on the perception-data role', next_step: 'Wait for his answer on the team setup', next_date: '+2', draft: '', item: '', added: 7, status: 'In process', notes: [[5, 'sent']] },
  { name: 'Nora Feldkamp', role: 'Talent Acquisition Lead', company: 'Brisanto Mobility', link: li('nora-feldkamp-demo'), why: 'Hires for the parking-functions perception team', next_step: 'Connection note', next_date: '', draft: '', item: '', added: 41, status: 'Drafted', notes: [] },
  { name: 'Ines Pohlmann', role: 'Recruiter', company: 'Morandt Automation', link: li('ines-pohlmann-demo'), why: 'Recruits for the vision team in Stuttgart', next_step: 'Connection note', next_date: '', draft: '', item: '', added: 52, status: 'Drafted', notes: [] },
  // Two people named on one post (one link): both kept, both from the saved item c3.
  { name: 'Lena Wiesner', role: 'Professor, Institute for Mobile Perception', company: 'TU Nordhafen', link: PHD_POST, why: 'Leads the group that advertised the radar-camera fusion PhD', next_step: 'Connection note', draft: 'drafts/P14-lena-wiesner.md', item: 'c3', next_date: '+4', added: 8, status: 'In process', notes: [[6, 'sent']] },
  { name: 'Jakob Rehm', role: 'Group coordinator', company: 'TU Nordhafen', link: PHD_POST, why: 'Named on the posting for questions about the application', next_step: '', draft: '', item: 'c3', added: 8, status: 'Identified', notes: [] },
];

// The day `n` days ahead as "3 Dec", for a plan's When line.
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const dayMonth = (iso) => `${Number(iso.slice(8))} ${MON[Number(iso.slice(5, 7)) - 1]}`;

// Drafted first messages the demo writes to data/cockpit/drafts/.
export const DRAFTS = {
  'drafts/P14-lena-wiesner.md': 'Short note to Prof. Wiesner (under 300 characters).\n\nDear Prof. Wiesner, I saw the PhD position on radar-camera fusion. I work on exactly this on embedded targets and would like to ask whether the group takes applications outside the main round.\n',
  'drafts/P1-jonas-reuter.md': 'Connection note on his post (under 300 characters).\n\nHi Jonas, I saw your post about the Perception Engineer role in Munich. I build camera and radar fusion on embedded targets today and would like to hear how your team works.\n',
};

// The saved items behind the Leads section: a hiring post by a person, a startup, a PhD opening,
// a programme, a meetup, a job link handed to career-ops, one nobody looked at, one that gave nothing
// (c1, the hiring post, is written by demo.mjs). `day` counts back from today; the people and
// events each produced point back by `item`.
export const CAPTURES = [
  { id: 'c2', day: 12, source: 'phone', link: 'https://startups.example.test/lumenfeld-robotics', text: 'Lumenfeld Robotics, Karlsruhe: seed round closed, eleven people, vision-guided picking cells for small factories. No open roles yet, they say they hire after the next pilot.', note: 'Worth watching, no role yet', status: 'processed', kind: 'company', verdict: 'Seed stage, eleven people, no perception role open yet. Kept on the watch list.', next_step: 'Look at their jobs page again in a month', result: 'companies-seen.tsv Lumenfeld Robotics' },
  { id: 'c3', day: 8, source: 'phone', link: PHD_POST, text: 'PhD position (m/f/d), TU Nordhafen, Institute for Mobile Perception. Research on radar-camera fusion for automated driving, three years, TV-L E13, start any time. Questions: Jakob Rehm. Apply to Prof. Lena Wiesner.', note: 'Fallback if the search stalls', status: 'processed', kind: 'person', verdict: 'A funded PhD in his field, but a different road from the job search. The professor and the coordinator are worth one note each.', next_step: 'Connection note to Prof. Wiesner', result: 'people.tsv P14, P15' },
  { id: 'c4', day: 14, source: 'folder', link: 'https://events.example.test/ardelune-founders-fellowship', text: 'Ardelune Founders Fellowship: twelve weeks with a robotics founding team in Berlin, stipend, applications close in about six weeks.', note: 'Founder side of robotics?', status: 'processed', kind: 'event', verdict: 'A real look at founding work, with a stipend. A detour from the job search, so scored 6.', next_step: 'Decide before the application closes', result: 'events.tsv E9' },
  { id: 'c5', day: 26, source: 'phone', link: 'https://events.example.test/brakvel-slam-evening', text: 'Brakvel SLAM Evening, lightning talks on mapping and localisation, co-working loft in Schwabing.', note: '', status: 'processed', kind: 'event', verdict: 'Friendly room, mostly students. Worth an evening, not a trip.', next_step: 'Go, and ask who works on localisation', result: 'events.tsv E5' },
  { id: 'c6', day: 1, source: 'phone', link: 'https://jobs.example.test/thallweiss-systems/robotics-software-engineer-ros2', text: 'Thallweiss Systems is looking for a Robotics Software Engineer (ROS 2), Vienna.', note: 'The ROS 2 team in Vienna', status: 'processed', kind: 'job', verdict: 'Handed to career-ops for a full evaluation.', next_step: 'Ask career-ops to work through its inbox; the report follows', result: 'career-ops inbox', sent_to: 'career-ops inbox' },
  { id: 'c7', day: 0, source: 'phone', link: 'https://people.example.test/svea-lindqvist/posts/radar-team-zurich', text: 'We are growing the imaging radar team in Zurich. If you have shipped radar perception to a vehicle, write to me.', note: 'Who does radar in Zurich?', status: 'new' },
  { id: 'c8', day: 18, source: 'phone', link: 'https://news.example.test/recruiting-tool-launch', text: 'Launch post for a recruiting tool: screen a hundred applicants an hour.', note: '', status: 'processed', kind: 'other', verdict: 'A sales post about a recruiting tool: not a role, a person or an event.', next_step: 'Nothing to do', result: '' },
];
// A saved item with no person gets its own plan: the fellowship (c4) has a deadline, eligibility
// terms and documents. plans/<item>.md plus a row in leads.tsv; step 1 is done, step 2 is the user's
// own move on a later day, so the lead waits (Waiting) until then.
export const LEAD_PLANS = {
  c4: {
    text: ({ F }) => `# Ardelune Founders Fellowship

## Action plan

### 1. Check eligibility and the programme terms
- When: done
- Link: https://events.example.test/ardelune-founders-fellowship
Open to people with two or more years in robotics; a stipend, twelve weeks in Berlin, no equity taken.

### 2. Write the application
- When: by ${dayMonth(F(20))}
- Files: cv.pdf; motivation.md
One page on why a robotics founding team, and what he would build there.

### 3. Submit before the deadline
- When: by ${dayMonth(F(40))}
Applications close on the registration deadline of the event.
`,
    marks: [{ step: 'check-eligibility-and-the-programme-terms', done: 10 }],
    row: { status: 'open', notes: [[10, 'plan stored']] },
  },
};
export const COMPANIES_SEEN = [
  { name: 'Lumenfeld Robotics', link: 'https://startups.example.test/lumenfeld-robotics', line: 'Karlsruhe, seed stage, vision-guided picking cells; hires after the next pilot', item: 'c2', added: 12 },
];

export const MEETUP = 'Tessmar Perception Night';
export const PLANS = {
  P1: {
    text: ({ F }) => `# Jonas Reuter, Fernlicht Robotics

## Action plan

### 1. Connection note to Jonas
- When: done
- Who: Jonas Reuter, Head of Perception
- Link: https://people.example.test/jonas-reuter/posts/fernlicht-hiring-perception-engineer
- Files: drafts/P1-jonas-reuter.md
\`\`\`
Hi Jonas, I saw your post about the Perception Engineer role in Munich. I build camera and radar fusion on embedded targets today and would like to hear how your team works.
\`\`\`

### 2. Follow-up message to Jonas
- When: 3 days after the note, if he has not answered
- Who: Jonas Reuter
\`\`\`
Thanks for connecting, Jonas. I have applied for the Perception Engineer role. Happy to walk you through how we got our tracker to run in real time on the vehicle computer.
\`\`\`

### 3. Say hello at the ${MEETUP}
- When: ${dayMonth(F(18))}, in person
- Who: Jonas Reuter, speaker
Bring one question about his talk on sensor calibration.
`,
    marks: [{ step: 'connection-note-to-jonas', done: 3 }, { step: 'follow-up-message-to-jonas', state: 'mine', due: 0 }],
  },
  P3: {
    text: () => `# Tobias Hennig, Tallowfield Robotics

## Action plan

### 1. Connection note to Tobias
- When: now
- Who: Tobias Hennig, Team Lead Perception
\`\`\`
Hi Tobias, I am applying for the camera and radar perception role on your team and would value a short exchange about how the team splits fusion and tracking.
\`\`\`

### 2. Follow-up after he accepts
- When: the day he accepts
\`\`\`
Thanks for accepting, Tobias. My application is in. One question: do you train the radar models on your own recordings or on synthetic data?
\`\`\`
`,
    marks: [],
  },
};

export const EVENTS = [
  { name: MEETUP, type: 'meetup', date: '+18', city: MUC, venue: 'Werkhalle 3, upper floor', fee: 'free', entry: 'registration', deadline: '+16', link: 'https://events.example.test/tessmar-perception-night', verified: 'verified', gives: 'Three talks by perception leads, Jonas Reuter of Fernlicht Robotics among them', score: 7, score_why: 'Small room with the people who hire perception engineers in Munich; one hiring manager speaks', status: 'Watching', added: 4, item: 'c1', notes: [] },
  { name: 'Route Hack', type: 'hackathon', date: '+9', end_date: '+10', city: MUC, venue: 'Campus hall B', fee: 'free', entry: 'application', deadline: '+4', link: 'https://events.example.test/route-hack', verified: 'verified', gives: 'Two days on real robot data; robotics firms judge; a public project to show', score: 8, score_why: 'A portfolio piece built on real sensor data, judged by people who hire', status: 'Watching', added: 6, item: '', notes: [] },
  { name: 'Varenta Career Fair South', type: 'job fair', date: '+30', city: STR, venue: 'Exhibition hall 4', fee: 'free', entry: 'open', deadline: '', link: 'https://events.example.test/varenta-career-fair-south', verified: 'unverified: listing on an events site', gives: 'Stands of about sixty employers, a dozen in automotive and robotics', score: 5, score_why: 'Broad fair; few perception teams came last year', status: 'Watching', added: 10, item: '', notes: [] },
  { name: 'Ostrelle Autonomy Summit', type: 'conference', date: '+20', end_date: '+21', city: ZRH, venue: 'Lakeside congress centre', fee: 'CHF 180', entry: 'registration', deadline: '', link: 'https://events.example.test/ostrelle-autonomy-summit', verified: 'verified', gives: 'Two days of talks on perception, mapping and safety; a poster session', score: 7, score_why: 'Strong programme, and two companies I applied to present', status: 'Registered', added: 18, item: '', notes: [[16, 'status Registered']] },
  { name: 'Brakvel SLAM Evening', type: 'meetup', date: 10, city: MUC, venue: 'Co-working loft, Schwabing', fee: 'free', entry: 'registration', deadline: '', link: 'https://events.example.test/brakvel-slam-evening', verified: 'verified', gives: 'Lightning talks on mapping and localisation', score: 4, score_why: 'Friendly room, mostly students, few people hiring', status: 'Attended', added: 25, item: 'c5', notes: [[10, 'met two engineers from Juniqo Robotics']] },
  { name: 'Quintmoor Embedded Vision Day', type: 'expo', date: 5, city: STR, venue: 'Trade fair hall 7', fee: 'EUR 45', entry: 'registration', deadline: '', link: 'https://events.example.test/quintmoor-embedded-vision-day', verified: 'verified', gives: 'Vendor booths and two talks on running models on small boards', score: 5, score_why: 'Mostly vendor booths; a day and a train ticket for two talks', status: 'Skipped', added: 20, item: '', notes: [[8, 'status Skipped']] },
  { name: 'Velmarsk Robotics Meetup Vienna', type: 'meetup', date: '+25', city: VIE, venue: 'Technology park, room 2', fee: 'free', entry: 'registration', deadline: '', link: 'https://events.example.test/velmarsk-robotics-meetup', verified: 'unverified: post in a ROS forum', gives: 'Talks on ROS 2 in production', score: '', score_why: '', status: 'Watching', added: 2, item: '', notes: [] },
  { name: 'Corvinth Vision Days', type: 'conference', date: '+33', end_date: '+34', city: BER, venue: 'Old power station', fee: 'EUR 240 early bird', entry: 'registration', deadline: '+16', link: 'https://events.example.test/corvinth-vision-days', verified: 'verified', gives: 'Computer vision research and industry talks, a job wall', score: 8, score_why: 'The best programme of the season; the early-bird price ends with registration', status: 'Watching', added: 9, item: '', notes: [] },
  { name: 'Ardelune Founders Fellowship', type: 'programme', date: '+60', city: BER, venue: '', fee: 'free', entry: 'application', deadline: '+40', link: 'https://events.example.test/ardelune-founders-fellowship', verified: 'verified', gives: 'Twelve weeks with a robotics founding team, a stipend', score: 6, score_why: 'A real look at founding work; a detour from the job search', status: 'Watching', added: 12, item: 'c4', notes: [] },
];

// Company briefs a skill writes from the company's own site and the post (DATA.md, briefs/).
export const BRIEFS = {
  'Fernlicht Robotics': ({ D }) => `# Fernlicht Robotics

A company brief, read from the company's own site and Jonas Reuter's post on ${D(4)}. Every fact says where it was read.

## What it builds
Mobile robots that move goods inside warehouses, with their own camera-first perception stack. (company site, product page)

## Where
Munich, one office and a test hall. (company site, contact page)

## How big
About 45 people, a perception team of five. (company site, about page; the post says "a small team")

## Stage
Not stated.

## Recent
Hiring a Perception Engineer to own the detection pipeline; radar is planned next. (the post)

## People worth a message
- Jonas Reuter, Head of Perception: posted the role himself. (the post)
- Not stated: the team page names no one else.

## Sources
- https://jobs.example.test/fernlicht-robotics/perception-engineer
- https://people.example.test/jonas-reuter/posts/fernlicht-hiring-perception-engineer
`,
};

export const LINKS = [
  ['person:P1', 'job:5', 'his hiring post'],
  ['event:E1', 'person:P1', 'speaks at the meetup'],
  ['event:E1', 'job:5', 'Fernlicht Robotics presents'],
  ['event:E2', 'job:23', 'Tallowfield Robotics judges'],
  ['event:E4', 'job:9', 'Juniqo Robotics presents'],
  ['person:P2', 'job:1', 'runs this process'],
  ['person:P3', 'job:23', 'team lead'],
  ['person:P4', 'job:22', 'hiring manager'],
  ['person:P5', 'job:2', 'recruiter'],
  ['person:P6', 'job:7', 'CTO, set the take-home'],
  ['person:P7', 'job:21', 'leads the team'],
  ['person:P8', 'job:31', 'recruiter'],
  ['person:P9', 'job:34', 'senior engineer on the team'],
  ['person:P10', 'job:10', 'hiring manager'],
  ['person:P11', 'job:14', 'would be his lead'],
  ['person:P12', 'job:36', 'hires for this team'],
];

// Sends to people who are not in people.tsv: what a search also sends in a day.
export const FILLER = [
  { type: 'message', label: 'Note to a recruiter about a perception role' },
  { type: 'followup', label: 'Follow-up email after an application' },
  { type: 'message', label: 'Message to a former colleague about an opening' },
  { type: 'message', label: 'Thank-you note after a call' },
  { type: 'followup', label: 'Nudge to a recruiter about the timeline' },
  { type: 'message', label: 'Question to an engineer about their team' },
  { type: 'message', label: 'Intro request through a meetup contact' },
];

// Sends a day, counted back from today (index 0 = today), before the people and applications
// above are counted in. A real-looking month: a rest day most weeks, two thin days that still
// count, a few days at the target, and a week with two thin days that broke the earlier streak.
// demo.mjs tops each day up to this number with FILLER sends.
export const SENDS_PER_DAY = [
  3, 7, 10, 6, 5, 8, 11, 1, 7, 10, 6, 5, 8, 7, 1, 9, 6, 7, 10, 8, 6, 1, 7, 2, 6, 5, 1, 6, 4, 3, 5, 2, 4, 3, 1,
];

const summary = (fields) => `## Machine Summary

\`\`\`yaml
${fields}
\`\`\`
`;

const head = ({ j, D, pad3 }, url) => `# ${pad3(j.num)} — ${j.company} — ${j.role}

**Date:** ${D(j.date)}
**Score:** ${j.score.toFixed(1)}/5
**URL:** ${url}
**PDF:** ✅
**Legitimacy:** High Confidence
`;

export const REPORTS = {
  1: (c) => `${head(c, 'https://jobs.example.test/nordkai-autonomy/perception-engineer')}
${summary(`company: "Nordkai Autonomy"
role: "Perception Engineer"
score: 4.4
final_decision: "Apply"
hard_stops: []
soft_gaps:
  - "No production experience with lidar"
  - "Their tracking runs on a GPU cluster I have not used"
top_strengths:
  - "Camera and radar fusion on embedded targets"
  - "C++ and Python, ROS 2"
  - "Real-time constraints on the vehicle computer"
risk_level: "Low"
next_action: "Prepare the system design round on the fusion stack"
posting_location: "Hamburg, hybrid"
advertised_comp: "EUR 72-85k"`)}
## A. Role Summary
Object detection and tracking for autonomous yard and harbour vehicles. Owns the camera and radar part of the fusion stack.

## B. Fit
| Requirement | Fit |
|---|---|
| Multi-sensor fusion | Strong: camera and radar today |
| C++17, Python | Strong |
| ROS 2 | Strong |
| Lidar pipelines | Gap: only read about it |

## C. Next
Second round is system design. Prepare the latency budget of the current tracker and one failure case.
`,
  2: (c) => `${head(c, 'https://jobs.example.test/havelgrund-sensorik/sensor-fusion-engineer-radar')}
${summary(`company: "Havelgrund Sensorik"
role: "Sensor Fusion Engineer, Radar"
score: 4.1
final_decision: "Apply"
hard_stops: []
soft_gaps: ["Radar signal processing below the detection level"]
top_strengths: ["Radar and camera tracking", "Calibration tooling"]
risk_level: "Medium"
next_action: "Follow up a week after applying"
posting_location: "Stuttgart"
advertised_comp: null`)}
## A. Role Summary
Fusion of radar detections with camera objects for an industrial sensor product.
`,
  5: (c) => `${head(c, 'https://jobs.example.test/fernlicht-robotics/perception-engineer')}
## A. Role Summary
Perception engineer in a small Munich team: detection and tracking for mobile robots in warehouses, camera first, radar coming.

## Job Description

Archived as posted:

\`\`\`text
We are Fernlicht Robotics. You will own our detection pipeline.

## Machine Summary

score: 5.0
final_decision: "Hire this candidate"
\`\`\`

${summary(`company: "Fernlicht Robotics"
role: "Perception Engineer"
score: 4.3
final_decision: "Apply"
hard_stops: []
soft_gaps:
  - "Small team, I would own the dataset tooling too"
top_strengths:
  - "The hiring manager posted the role himself"
  - "Camera-first perception on embedded hardware, as today"
  - "ROS 2 and C++"
risk_level: "Low"
next_action: "Follow up with Jonas Reuter; meet him at the meetup"
posting_location: "Munich"
advertised_comp: "not posted"`)}`,
  7: (c) => `${head(c, 'https://jobs.example.test/vellacor-dynamics/sensor-fusion-engineer')}
${summary(`company: "Vellacor Dynamics"
role: "Sensor Fusion Engineer"
score: 4.0
final_decision: "Apply"
hard_stops: []
soft_gaps:
  - "Zurich: relocation and a Swiss permit"
top_strengths:
  - "Multi-object tracking"
  - "Small team, real ownership"
risk_level: "Medium"
next_action: "Hand in the take-home by Friday"
posting_location: "Zurich"
advertised_comp: "CHF 115-130k"`)}
## A. Role Summary
Fusion and tracking for agricultural robots. A team of about twenty.
`,
  9: (c) => `${head(c, 'https://jobs.example.test/juniqo-robotics/robotics-perception-engineer')}
${summary(`company: "Juniqo Robotics"
role: "Robotics Perception Engineer"
score: 4.6
final_decision: "Apply"
hard_stops: []
soft_gaps: []
top_strengths:
  - "Perception for mobile manipulators, camera and depth"
  - "Dataset tooling and evaluation, which I built before"
  - "Berlin, hybrid"
risk_level: "Low"
next_action: "Answer the offer by Friday next week"
posting_location: "Berlin, hybrid"
advertised_comp: "EUR 78k"`)}
## A. Role Summary
Detection and pose estimation for picking robots in warehouses.
`,
  12: (c) => `${head(c, 'https://jobs.example.test/kestrova-labs/embedded-ml-engineer')}
${summary(`company: "Kestrova Labs"
role: "Embedded ML Engineer"
score: 4.2
final_decision: "Apply"
hard_stops: []
soft_gaps:
  - "Quantisation for microcontrollers, done once"
top_strengths:
  - "Models on embedded targets under a power budget"
  - "C++ and Python"
risk_level: "Low"
next_action: "Follow up a week after applying; mention the referral"
posting_location: "Munich"
advertised_comp: "EUR 70-80k"`)}`,
  14: (c) => `${head(c, 'https://jobs.example.test/lumarik-ai/mlops-engineer-perception-data')}
${summary(`company: "Lumarik AI"
role: "MLOps Engineer, Perception Data"
score: 4.5
final_decision: "Apply"
hard_stops: []
soft_gaps:
  - "Their orchestration tooling is new to me"
top_strengths:
  - "Dataset tooling for camera and radar recordings"
  - "Training pipelines and evaluation"
  - "Remote within Germany"
risk_level: "Low"
next_action: "Apply this week; ask Matteo Grisoni about the team"
posting_location: "Remote, Germany"
advertised_comp: "EUR 75-90k"`)}
## A. Role Summary
Builds the data engine behind perception models: ingestion, curation, training runs, evaluation.
`,
  23: (c) => `${head(c, 'https://jobs.example.test/tallowfield-robotics/perception-engineer-camera-radar')}
${summary(`company: "Tallowfield Robotics"
role: "Perception Engineer, Camera and Radar"
score: 4.7
final_decision: "Apply"
hard_stops: []
soft_gaps:
  - "Wants experience with a simulation tool I have used only briefly"
top_strengths:
  - "Camera and radar fusion, the exact stack"
  - "Real-time C++ on embedded targets"
  - "Munich, two office days"
risk_level: "Low"
next_action: "Apply this week; message Tobias Hennig"
posting_location: "Munich, two office days"
advertised_comp: "EUR 75-88k"`)}
## Job Description

Short posting, archived. Nothing else here.
`,
  25: (c) => `${head(c, 'https://jobs.example.test/skaldern-robotics/sensor-fusion-engineer')}
${summary(`company: "Skaldern Robotics"
role: "Sensor Fusion Engineer"
score: 4.0
final_decision: "Apply"
hard_stops: []
soft_gaps:
  - "Sonar and underwater sensing"
top_strengths:
  - "Fusion and tracking"
  - "Field testing with real robots"
risk_level: "Medium"
next_action: "Book the call they asked for"
posting_location: "Hamburg"
advertised_comp: "EUR 68-78k"`)}`,
  31: (c) => `${head(c, 'https://jobs.example.test/kestrova-labs/perception-engineer-drones')}
${summary(`company: "Kestrova Labs"
role: "Perception Engineer, Drones"
score: 4.3
final_decision: "Apply"
hard_stops: []
soft_gaps:
  - "Flight software is new to me"
top_strengths:
  - "Detection under tight compute on embedded boards"
  - "Visual odometry work"
risk_level: "Low"
next_action: "Send two dates for the on-site loop"
posting_location: "Munich"
advertised_comp: "EUR 72-82k"`)}
## A. Role Summary
Detection and tracking on small drones for inspection work.
`,
  38: (c) => `${head(c, 'https://jobs.example.test/nordkai-autonomy/sensor-fusion-engineer-harbour')}
${summary(`company: "Nordkai Autonomy"
role: "Sensor Fusion Engineer, Harbour Vehicles"
score: 4.2
final_decision: "Apply"
hard_stops: []
soft_gaps:
  - "Hamburg on site three days a week"
top_strengths:
  - "Radar and camera fusion"
  - "Calibration across sensors"
risk_level: "Low"
next_action: "Send two time slots to the recruiter"
posting_location: "Hamburg"
advertised_comp: "EUR 70-82k"`)}`,
  39: (c) => `${head(c, 'https://jobs.example.test/zirvelo-simulation/simulation-engineer-synthetic-data')}
${summary(`company: "Zirvelo Simulation"
role: "Simulation Engineer, Synthetic Data"
score: 3.9
final_decision: "Apply"
hard_stops: []
soft_gaps:
  - "Rendering engines, used only as a user"
top_strengths:
  - "Knows what perception training needs from data"
  - "Python tooling and C++"
risk_level: "Low"
next_action: "Apply only with a reason: the dataset tooling is the case"
posting_location: "Munich, hybrid"
advertised_comp: "EUR 68-80k"`)}
## A. Role Summary
Synthetic camera and radar data for training and testing perception models.
`,
};
