// Skill registry + router.
//
// Every entry records name, source, license, version, purpose, dependencies,
// supported tasks, limitations and the guidance text injected into prompts.
// All skills below are authored in this repository (source: veyra-internal,
// license MIT — the repository licence). External skills can be registered via
// registerExternalSkill() only after the inspection checklist in SECURITY.md
// §Skill supply chain has been completed; external guidance is treated as
// untrusted data and is never merged into system instructions.
import type { Skill } from './types';

const SOURCE = 'veyra-internal';
const LICENSE = 'MIT';
const VERSION = '1.0.0';

function skill(
  id: string,
  name: string,
  purpose: string,
  guidance: string,
  keywords: string[],
  supportedTasks: string[],
  limitations: string,
  dependencies: string[] = [],
): Skill {
  return {
    id,
    name,
    source: SOURCE,
    license: LICENSE,
    version: VERSION,
    purpose,
    guidance,
    keywords,
    supportedTasks,
    limitations,
    dependencies,
    trusted: true,
  };
}

export const SKILLS: Skill[] = [
  skill(
    'impeccable',
    'Impeccable',
    'Hold every output to a craft standard: alignment, rhythm, restraint.',
    'Before answering, check alignment to a grid, consistent radii and spacing, and remove any element that does not earn its place. Prefer fewer, better decisions.',
    ['craft', 'quality', 'polish', 'restraint'],
    ['audit', 'redesign', 'chat'],
    'Subjective standard; it does not replace measured checks.',
  ),
  skill(
    'taste',
    'Taste',
    'Judge aesthetic direction with a point of view rather than averaging trends.',
    'Name one clear design direction and commit to it. Avoid mixing competing aesthetics (e.g. brutalist type with glassmorphism surfaces) in a single variation.',
    ['taste', 'direction', 'aesthetic', 'style'],
    ['redesign', 'chat'],
    'Taste is contextual; always tie choices to the brand and audience evidence supplied.',
  ),
  skill(
    'responsive-analysis',
    'Responsive design analysis',
    'Interpret captures across breakpoints and find where layouts break.',
    'Compare the same page across supplied viewports. Report overflow, collapsed grids, oversized type and hidden navigation with the device where each occurs.',
    ['responsive', 'breakpoint', 'mobile', 'overflow', 'viewport'],
    ['audit', 'responsive'],
    'Only reports what the captures show; untested breakpoints are unknown.',
  ),
  skill(
    'typography-systems',
    'Typography systems',
    'Design coherent type scales, pairing and hierarchy.',
    'Propose a modular scale (ratio 1.2–1.333), two families maximum plus monospace for data, and map every measured size to a named token.',
    ['typography', 'font', 'scale', 'hierarchy', 'line-height'],
    ['audit', 'typography', 'redesign'],
    'Cannot verify font licensing for a scanned site.',
  ),
  skill(
    'colour-theory',
    'Colour theory',
    'Reason about hue, saturation, value and palette roles.',
    'Assign each colour a role (surface, text, accent, border, state). Keep saturation consistent within a palette and check every text/surface pair for contrast.',
    ['colour', 'color', 'palette', 'hue', 'contrast'],
    ['audit', 'colour', 'redesign'],
    'Palette extraction depends on computed styles captured at runtime.',
  ),
  skill(
    'visual-hierarchy',
    'Visual hierarchy',
    'Ensure the most important element wins attention.',
    'Identify the primary action per section and verify it has the strongest combination of size, contrast and space. Demote secondary elements deliberately.',
    ['hierarchy', 'emphasis', 'priority', 'cta'],
    ['audit', 'redesign'],
    'Judgement-based; confirm with the measured contrast and size data.',
  ),
  skill(
    'layout-composition',
    'Layout composition',
    'Compose sections using grid, balance and negative space.',
    'Describe the layout as columns and rhythm before changing it. Preserve container width and gutter consistency; avoid centring everything.',
    ['layout', 'grid', 'composition', 'alignment', 'whitespace'],
    ['audit', 'redesign', 'layout'],
    'Structural DOM changes are out of scope — only style-level operations are applied.',
  ),
  skill(
    'accessibility-wcag',
    'Accessibility (WCAG 2.2 AA)',
    'Evaluate and remediate common accessibility failures.',
    'Prioritise contrast, accessible names, heading order, focus visibility and target size. Never claim an audit is complete without a manual assistive-technology pass.',
    ['accessibility', 'a11y', 'wcag', 'contrast', 'aria', 'screen-reader'],
    ['audit', 'accessibility'],
    'Automated checks cannot detect all issues; keyboard and screen-reader testing stays manual.',
  ),
  skill(
    'ux-heuristics',
    'UX heuristics',
    'Apply Nielsen-style heuristics to interface critique.',
    'Check visibility of system status, match to the real world, user control, consistency, error prevention, recognition over recall, flexibility, minimalism, error recovery and help.',
    ['ux', 'heuristics', 'usability', 'consistency'],
    ['audit', 'chat'],
    'Heuristics are qualitative; pair them with measured findings.',
  ),
  skill(
    'design-systems',
    'Design systems',
    'Structure tokens, components and documentation.',
    'Propose token layers (primitive → semantic → component) and show how each captured value maps into them. Keep naming predictable and stable.',
    ['design-system', 'tokens', 'components', 'naming'],
    ['audit', 'redesign', 'export'],
    'Generating a full component library is out of scope.',
  ),
  skill(
    'component-consistency',
    'Component consistency',
    'Detect drift between repeated components.',
    'Group similar elements (buttons, cards, inputs) and flag differing radii, paddings, colours or type sizes; recommend one canonical variant per role.',
    ['consistency', 'components', 'drift', 'variants'],
    ['audit', 'components'],
    'Detection is selector and style based; visually similar markup may differ.',
  ),
  skill(
    'visual-regression',
    'Visual regression',
    'Interpret pixel diffs and layout shift reports.',
    'Treat a diff as a signal, not a verdict: identify which band changed, whether it is content or layout, and whether dynamic content explains it. Recommend masking where appropriate.',
    ['regression', 'diff', 'heatmap', 'comparison', 'pixel'],
    ['audit', 'compare'],
    'Pixel diffs cannot distinguish intended from unintended change without context.',
  ),
  skill(
    'conversion-design',
    'Conversion design',
    'Improve clarity of value proposition and calls to action.',
    'Ensure one primary CTA per view, a benefit-led headline, and removal of friction (unclear labels, competing actions). Never use dark patterns.',
    ['conversion', 'cta', 'funnel', 'copy'],
    ['audit', 'redesign'],
    'No A/B evidence is available from a static scan; recommendations are hypothesis-level.',
  ),
  skill(
    'interaction-design',
    'Interaction design',
    'Reason about states, feedback and motion.',
    'Specify hover, focus, active, disabled and loading states for interactive elements; keep motion under 250ms and respect prefers-reduced-motion.',
    ['interaction', 'states', 'motion', 'feedback', 'hover'],
    ['audit', 'redesign'],
    'Captures are static; interaction states are inferred from styles, not observed.',
  ),
  skill(
    'mobile-first',
    'Mobile-first design',
    'Start from small screens and scale up.',
    'Design the 360–430px layout first: single column, readable type, 44px targets, thumb-reachable primary actions. Then add complexity at larger widths.',
    ['mobile', 'small-screen', 'touch', 'responsive'],
    ['audit', 'redesign', 'responsive'],
    'Emulated viewports are not physical devices.',
  ),
  skill(
    'editorial-design',
    'Editorial design',
    'Apply print-derived composition to long-form web pages.',
    'Use a measure of 60–75 characters, clear deck/standfirst hierarchy, generous leading (1.5–1.7 for body) and deliberate alignment.',
    ['editorial', 'long-form', 'measure', 'leading'],
    ['redesign', 'typography'],
    'Editorial treatments can conflict with dense app UIs.',
  ),
  skill(
    'saas-interface',
    'SaaS interface design',
    'Design product marketing and app surfaces for software companies.',
    'Lead with the outcome, show the product, keep pricing legible, and reduce navigation to what a buyer needs. Avoid feature-dump hero sections.',
    ['saas', 'product', 'pricing', 'landing'],
    ['audit', 'redesign'],
    'Domain assumptions may not fit non-software sites.',
  ),
  skill(
    'dashboard-design',
    'Dashboard design',
    'Design data-dense interfaces that stay readable.',
    'Set a type scale for data (tabular numerals, 12–14px minimum), consistent density levels, and clear empty/loading states. Avoid decorative charts.',
    ['dashboard', 'data', 'tables', 'density', 'charts'],
    ['audit', 'redesign'],
    'Cannot evaluate real data volumes from a marketing page.',
  ),
  skill(
    'landing-page',
    'Landing-page design',
    'Structure single-purpose pages that convert.',
    'Sequence: promise → proof → product → objection handling → CTA. Keep one conversion goal per page and remove outbound distractions.',
    ['landing', 'funnel', 'hero', 'cta', 'sections'],
    ['audit', 'redesign'],
    'Structure recommendations need copy ownership to implement fully.',
  ),
  skill(
    'token-generation',
    'Design token generation',
    'Turn measured values into exportable tokens.',
    'Emit primitive, semantic and component tokens as JSON plus CSS custom properties. Name by role, never by literal value.',
    ['tokens', 'css-variables', 'json', 'export'],
    ['export', 'redesign'],
    'Tokens are derived from captured computed styles only.',
  ),
  skill(
    'spacing-rhythm',
    'Spacing and vertical rhythm',
    'Build predictable spacing from a single scale.',
    'Use a 4px base scale; keep section padding in 64–128px steps on desktop and halve it on mobile. Never mix unrelated one-off values.',
    ['spacing', 'rhythm', 'padding', 'gap', 'margin'],
    ['audit', 'spacing', 'redesign'],
    'Existing frameworks may constrain achievable spacing.',
  ),
  skill(
    'contrast-remediation',
    'Contrast remediation',
    'Fix failing colour pairs with minimal brand disruption.',
    'Adjust the lighter of the two colours first, in small steps, until 4.5:1 (body) or 3:1 (large text) is reached. Preserve hue where possible.',
    ['contrast', 'wcag', 'colour', 'accessibility'],
    ['audit', 'accessibility', 'colour'],
    'Only the sampled pairs are verified; re-measure after applying.',
  ),
  skill(
    'form-design',
    'Form design',
    'Design forms that are easy to complete and validate.',
    'One column, visible labels above inputs, inline validation after blur, clear required markers, and a single submit action with a descriptive label.',
    ['forms', 'inputs', 'labels', 'validation'],
    ['audit', 'accessibility', 'components'],
    'Server-side validation cannot be assessed from a capture.',
  ),
  skill(
    'navigation-design',
    'Navigation design',
    'Design information architecture and menus.',
    'Keep top-level items to 5–7, label them with user language, mark the active item, and provide a reachable mobile menu with focus management.',
    ['navigation', 'menu', 'ia', 'header', 'navbar'],
    ['audit', 'navigation', 'redesign'],
    'IA changes require content-owner decisions.',
  ),
  skill(
    'header-patterns',
    'Header patterns',
    'Evaluate sticky, transparent and condensed headers.',
    'Check header height against viewport, contrast over hero imagery, behaviour on scroll, and whether the primary CTA remains reachable.',
    ['header', 'navbar', 'sticky', 'navigation'],
    ['audit', 'navigation'],
    'Scroll behaviour is not captured in static screenshots.',
  ),
  skill(
    'footer-patterns',
    'Footer patterns',
    'Reduce footer clutter while keeping required links.',
    'Group links into 3–5 labelled columns, keep legal and contact information discoverable, and avoid duplicating the full navigation.',
    ['footer', 'links', 'sitemap', 'legal'],
    ['audit', 'navigation'],
    'Legal requirements vary by jurisdiction.',
  ),
  skill(
    'hero-design',
    'Hero design',
    'Design above-the-fold sections that communicate value.',
    'One headline with a concrete benefit, one supporting sentence, one primary CTA, and imagery that shows the product or outcome — not generic stock.',
    ['hero', 'above-the-fold', 'headline', 'cta'],
    ['audit', 'redesign'],
    'Copywriting changes need approval from the content owner.',
  ),
  skill(
    'pricing-page',
    'Pricing presentation',
    'Make plans comparable and decisions easy.',
    'Align features across tiers, highlight the recommended plan, show currency and period clearly, and keep the comparison table scannable.',
    ['pricing', 'plans', 'tiers', 'comparison'],
    ['audit', 'redesign'],
    'Pricing strategy is a business decision, not a design one.',
  ),
  skill(
    'card-design',
    'Card design',
    'Design repeatable card components.',
    'Fix a consistent padding, radius, border/shadow strategy and image aspect ratio. Keep the action target the whole card or a clearly labelled button.',
    ['cards', 'components', 'grid', 'consistency'],
    ['audit', 'components', 'redesign'],
    'Card semantics vary widely between frameworks.',
  ),
  skill(
    'button-design',
    'Button design',
    'Build a clear button hierarchy.',
    'Define primary, secondary and tertiary styles with distinct weight and colour, minimum 44px touch height, and visible focus rings.',
    ['buttons', 'cta', 'hierarchy', 'touch'],
    ['audit', 'components', 'redesign'],
    'Component libraries may override local styles.',
  ),
  skill(
    'iconography',
    'Iconography',
    'Use icons consistently and accessibly.',
    'One icon family, one stroke weight, 16/20/24px sizes, and an accessible name for every icon-only control.',
    ['icons', 'glyphs', 'svg', 'accessibility'],
    ['audit', 'components'],
    'Icon libraries cannot be swapped by style operations alone.',
  ),
  skill(
    'image-treatment',
    'Image treatment',
    'Handle photography, cropping and aspect ratios.',
    'Keep a consistent aspect ratio per placement, use object-fit: cover for crops, provide alt text, and compress to modern formats.',
    ['images', 'photography', 'crop', 'aspect-ratio', 'alt'],
    ['audit', 'redesign', 'accessibility'],
    'Veyra does not modify the source site’s image files.',
  ),
  skill(
    'background-treatment',
    'Background treatment',
    'Choose surfaces, gradients and patterns with restraint.',
    'Prefer solid surfaces; if a gradient is needed keep it subtle and check text contrast at both ends. Never place text over busy imagery without a scrim.',
    ['background', 'gradient', 'surface', 'scrim'],
    ['audit', 'redesign', 'colour'],
    'Complex background images need manual review for licensing.',
  ),
  skill(
    'shadow-elevation',
    'Shadow and elevation',
    'Express depth consistently.',
    'Use 2–3 elevation levels with matched blur/offset ratios and a single shadow colour derived from the ink colour, not pure black.',
    ['shadow', 'elevation', 'depth', 'cards'],
    ['audit', 'redesign'],
    'Elevation meaning differs between flat and material systems.',
  ),
  skill(
    'radius-consistency',
    'Border radius consistency',
    'Keep corner radii coherent.',
    'Pick one radius scale (e.g. 4/8/12/999) and apply it by component role; nested elements use a smaller radius than their container.',
    ['radius', 'corners', 'consistency'],
    ['audit', 'redesign', 'components'],
    'Radius alone rarely fixes a weak layout.',
  ),
  skill(
    'dark-mode',
    'Dark mode design',
    'Produce dark themes that stay legible.',
    'Avoid pure black; use desaturated surfaces, reduce shadow reliance, lower saturation of accent colours and re-check contrast for every pair.',
    ['dark-mode', 'theme', 'contrast', 'colour'],
    ['redesign', 'colour'],
    'Requires a token layer to be maintainable.',
  ),
  skill(
    'light-theme',
    'Light theme design',
    'Produce light themes with clear separation.',
    'Use off-white surfaces, one hairline border colour, and elevation through subtle shadow rather than heavy outlines.',
    ['light-theme', 'theme', 'surface'],
    ['redesign', 'colour'],
    'Pure white surfaces can increase glare on OLED screens.',
  ),
  skill(
    'brand-alignment',
    'Brand alignment',
    'Keep redesigns faithful to the existing brand.',
    'Extract the measured palette and typography first and treat them as constraints. Propose changes that preserve recognisability unless a rebrand is requested.',
    ['brand', 'identity', 'palette', 'faithful'],
    ['redesign', 'chat', 'audit'],
    'Brand guidelines are not visible from a public page.',
  ),
  skill(
    'content-hierarchy',
    'Content hierarchy',
    'Order content by user need.',
    'Rank each section by the question it answers for a first-time visitor and recommend reordering only when the current order blocks comprehension.',
    ['content', 'order', 'sections', 'hierarchy'],
    ['audit', 'redesign'],
    'Section reordering is a structural change; Veyra previews style-level changes.',
  ),
  skill(
    'copy-clarity',
    'Copy clarity',
    'Tighten microcopy and headings.',
    'Prefer active voice, concrete nouns, and one idea per sentence. Keep buttons verb-led and specific ("Start a scan" not "Submit").',
    ['copy', 'microcopy', 'writing', 'labels'],
    ['audit', 'chat'],
    'Copy edits are suggestions; Veyra does not rewrite the live site.',
  ),
  skill(
    'whitespace',
    'Whitespace strategy',
    'Use negative space to create focus.',
    'Increase space around primary actions and between section groups; keep related items closer than unrelated ones (proximity).',
    ['whitespace', 'space', 'proximity', 'density'],
    ['audit', 'spacing', 'redesign'],
    'Adding space can push key content below the fold.',
  ),
  skill(
    'density-control',
    'Density control',
    'Balance information density against comprehension.',
    'Choose a density target per surface (comfortable for marketing, compact for data) and apply it consistently to padding, row height and type size.',
    ['density', 'compact', 'tables', 'spacing'],
    ['audit', 'spacing'],
    'Density is audience-dependent.',
  ),
  skill(
    'grid-systems',
    'Grid systems',
    'Define columns, gutters and container behaviour.',
    'Use a 12-column grid with 24px gutters and a max container of 1200–1440px; keep gutters fluid between breakpoints.',
    ['grid', 'columns', 'gutter', 'container'],
    ['audit', 'layout', 'redesign'],
    'Grid changes usually need markup edits, not just CSS.',
  ),
  skill(
    'container-width',
    'Container width',
    'Choose readable content widths.',
    'Cap text measure at 65–75 characters; keep full-bleed imagery separate from text containers.',
    ['container', 'max-width', 'measure', 'layout'],
    ['audit', 'layout'],
    'Measure depends on the chosen font size.',
  ),
  skill(
    'breakpoint-strategy',
    'Breakpoint strategy',
    'Set breakpoints from content, not devices.',
    'Add a breakpoint where the layout breaks, not where a device size appears. Document each breakpoint with its container width and column count.',
    ['breakpoints', 'responsive', 'media-queries'],
    ['audit', 'responsive'],
    'Captured viewports are samples, not exhaustive.',
  ),
  skill(
    'touch-targets',
    'Touch target sizing',
    'Ensure interactive elements are tappable.',
    'Minimum 24×24px (WCAG 2.2 AA), 44×44px recommended; add spacing between adjacent targets.',
    ['touch', 'targets', 'mobile', 'accessibility'],
    ['audit', 'accessibility', 'responsive'],
    'Visual size and hit area can differ; verify with pointer events.',
  ),
  skill(
    'focus-management',
    'Focus visibility and order',
    'Make keyboard navigation predictable.',
    'Every interactive element needs a visible focus indicator with at least 3:1 contrast against its background; focus order must match DOM order.',
    ['focus', 'keyboard', 'accessibility', 'a11y'],
    ['audit', 'accessibility'],
    'Focus order cannot be fully verified from a screenshot.',
  ),
  skill(
    'semantic-structure',
    'Semantic HTML structure',
    'Check landmarks, headings and roles.',
    'Prefer native elements (header, nav, main, footer, button) over div+role; keep one h1 per page and no skipped levels.',
    ['semantics', 'html', 'landmarks', 'headings'],
    ['audit', 'accessibility'],
    'Framework output may limit semantic control.',
  ),
  skill(
    'media-alternatives',
    'Alternative text strategy',
    'Write useful alt text.',
    'Describe the function of content images; use empty alt for decoration; never include "image of".',
    ['alt-text', 'images', 'accessibility'],
    ['audit', 'accessibility'],
    'Alt text needs domain knowledge for accuracy.',
  ),
  skill(
    'motion-design',
    'Motion and reduced-motion support',
    'Use animation purposefully.',
    'Animate state changes only, keep durations 150–250ms, use transform/opacity, and provide a prefers-reduced-motion fallback.',
    ['motion', 'animation', 'reduced-motion'],
    ['audit', 'redesign'],
    'Motion cannot be assessed from static captures.',
  ),
  skill(
    'loading-states',
    'Loading and empty states',
    'Design for waiting and absence.',
    'Use skeletons that match final layout, never spinners for content that loads in under 300ms, and give empty states a next action.',
    ['loading', 'skeleton', 'empty-state', 'ux'],
    ['audit', 'components'],
    'Requires runtime behaviour to validate.',
  ),
  skill(
    'error-states',
    'Error state design',
    'Make failures recoverable.',
    'Explain what happened, why, and the exact next step; keep error text near the field and never only in colour.',
    ['errors', 'validation', 'ux', 'forms'],
    ['audit', 'components'],
    'Error paths are rarely visible on public pages.',
  ),
  skill(
    'internationalisation',
    'Internationalisation readiness',
    'Prepare layouts for other languages.',
    'Allow 30–40% text expansion, avoid fixed-width buttons, support logical properties (margin-inline) and RTL flipping.',
    ['i18n', 'rtl', 'localisation', 'layout'],
    ['audit', 'responsive'],
    'Cannot test translations without content.',
  ),
  skill(
    'performance-perception',
    'Perceived performance',
    'Make interfaces feel fast.',
    'Prioritise LCP element loading, reserve space for media to avoid CLS, defer non-critical scripts and show progressive image placeholders.',
    ['performance', 'lcp', 'cls', 'speed'],
    ['audit'],
    'Veyra measures design signals, not field performance data.',
  ),
  skill(
    'seo-structure',
    'Structural SEO signals',
    'Check crawlable, semantic page structure.',
    'Verify one h1, descriptive title, logical heading order, crawlable internal links and no content hidden behind interactions.',
    ['seo', 'headings', 'links', 'structure'],
    ['audit'],
    'Ranking factors are outside Veyra’s scope; no ranking claims are made.',
  ),
  skill(
    'analytics-privacy',
    'Analytics and privacy hygiene',
    'Spot consent and tracking issues.',
    'Check that consent banners do not block content, that cookie categories are described plainly, and that tracking respects the stated policy.',
    ['privacy', 'cookies', 'consent', 'gdpr'],
    ['audit'],
    'Not legal advice; requires a compliance review.',
  ),
  skill(
    'ecommerce-pdp',
    'Product page design',
    'Optimise product detail presentation.',
    'Keep price, availability and add-to-cart visible without scrolling; use consistent gallery aspect ratios and clear variant selectors.',
    ['ecommerce', 'product', 'gallery', 'price'],
    ['audit', 'redesign'],
    'Checkout behaviour cannot be inspected safely.',
  ),
  skill(
    'trust-signals',
    'Trust and social proof',
    'Present credibility without clutter.',
    'Place proof near the decision point, keep logos monochrome and evenly sized, and avoid unverifiable claims.',
    ['trust', 'testimonials', 'logos', 'proof'],
    ['audit', 'redesign'],
    'Authenticity of claims cannot be verified.',
  ),
  skill(
    'handoff-documentation',
    'Developer handoff documentation',
    'Write specs engineers can implement.',
    'Provide tokens, selectors, before/after values, acceptance checks and a validation checklist. Never invent file paths or repository structure.',
    ['handoff', 'spec', 'documentation', 'export'],
    ['export', 'chat'],
    'Implementation paths must come from the target repository.',
  ),
  skill(
    'coding-agent-brief',
    'Coding-agent brief',
    'Produce briefs consumable by coding agents.',
    'Structure output as: context, constraints, exact changes, files to inspect (only those provided by the user), verification steps. Prefer diffs over prose where possible.',
    ['agent', 'brief', 'codex', 'claude-code', 'opencode'],
    ['export'],
    'Veyra never fabricates repository paths or source code.',
  ),
  skill(
    'design-audit-report',
    'Design audit reporting',
    'Summarise findings for stakeholders.',
    'Lead with the highest-impact measured finding, group by category, and close with a short ordered action list. State confidence basis for each item.',
    ['report', 'summary', 'audit', 'stakeholders'],
    ['audit', 'export'],
    'Summaries inherit the limits of the underlying measurements.',
  ),
  skill(
    'section-analysis',
    'Section-level analysis',
    'Analyse one section in isolation with context.',
    'When a section is selected, evaluate it against the page’s tokens and keep enough surrounding context to judge contrast and spacing.',
    ['section', 'hero', 'footer', 'navbar', 'isolation'],
    ['audit', 'section', 'chat'],
    'Section boundaries are detected heuristically; confidence is reported.',
  ),
  skill(
    'comparison-interpretation',
    'Before/after comparison',
    'Interpret comparison views honestly.',
    'State what changed, what stayed identical, and any dimension or capture-condition differences. Never present an approximation as an exact recreation.',
    ['comparison', 'before-after', 'diff', 'slider'],
    ['compare', 'chat'],
    'Previews are isolated renders, not the live site.',
  ),
  skill(
    'design-qa',
    'Design QA checklist',
    'Run a pre-handoff quality pass.',
    'Verify tokens match the spec, contrast passes at every size, spacing follows the scale, states exist, and responsive behaviour was checked at three widths.',
    ['qa', 'checklist', 'review', 'handoff'],
    ['audit', 'export'],
    'Manual QA is still required before release.',
  ),
];

const externalSkills: Skill[] = [];

export function allSkills(): Skill[] {
  return [...SKILLS, ...externalSkills];
}

export function getSkill(id: string): Skill | undefined {
  return allSkills().find((s) => s.id === id);
}

/**
 * Register an externally sourced skill. Refuses entries without a completed
 * inspection record — external content is untrusted and is quarantined from
 * system instructions (it is only ever surfaced as reference text).
 */
export function registerExternalSkill(input: Omit<Skill, 'trusted'> & { inspected: Skill['inspected'] }): {
  ok: boolean;
  error?: string;
  skill?: Skill;
} {
  if (!input.inspected?.repository || !input.inspected.licenseVerified) {
    return {
      ok: false,
      error: 'External skills require an inspection record with a verified licence. See SECURITY.md §Skill supply chain.',
    };
  }
  if (allSkills().some((s) => s.id === input.id)) return { ok: false, error: `Skill id "${input.id}" already exists.` };
  const s: Skill = { ...input, trusted: false };
  externalSkills.push(s);
  return { ok: true, skill: s };
}

/** Route: select the most relevant skills for a task and free text. */
export function selectSkills(input: { task: string; text?: string; categories?: string[]; limit?: number }): Skill[] {
  const limit = input.limit ?? 6;
  const haystack = `${input.text || ''} ${(input.categories || []).join(' ')}`.toLowerCase();
  const scored = allSkills().map((s) => {
    let score = 0;
    if (s.supportedTasks.includes(input.task)) score += 5;
    for (const k of s.keywords) if (haystack.includes(k.toLowerCase())) score += 2;
    for (const c of input.categories || []) if (s.keywords.some((k) => k.toLowerCase() === c.toLowerCase())) score += 3;
    if (s.id === 'impeccable' || s.id === 'taste') score += 1; // always-on craft baseline
    return { s, score };
  });
  return scored
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((x) => x.s);
}

export function skillsPromptBlock(skills: Skill[]): string {
  if (!skills.length) return '';
  return skills.map((s) => `- ${s.name}: ${s.guidance}`).join('\n');
}
