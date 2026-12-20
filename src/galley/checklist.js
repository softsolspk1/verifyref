// galley/checklist.js - the PJPS Galley Proof Checklist (the journal's own form, galley-proof-checklist.docx, Dec 2026
// edition): 75 questions in 17 sections, answered from the accepted manuscript before it is typeset. Each answer is
// Yes / No / NA with the evidence it was read from and the places to correct; the editor can change any answer. Every
// No goes to the Report (parameter, non-compliance, location with heading and page, corrective action), in the order of
// the manuscript. Read from the Word file itself (italic "p", "et al." and species names, tables and their footnotes, the
// figures in it, its page breaks), the figure files and supplementary files the authors sent, the reporting checklist
// they attached, and - when the editor picks one - the manuscript's Full Screening Report (similarity, AI-writing and
// Modules 1-5, PJPS Scribe, Preliminary Review Sheet). Cloudflare Workers AI (GALLEY_AI_MODEL, else Llama 4 Scout)
// reads the judgement questions - title vs abstract, the abstract's background and design, group names, the abstract
// against the Methods and Results, Results vs Methods, Discussion vs Results, the Conclusion vs the Discussion and the
// objectives, limitations, novelty, the species names to italicise and the figures (panels, axes, values, trends,
// sharpness); every AI finding must quote the manuscript, and the rules answer when it is not set or does not answer.
// Web platform and desktop alike.
const fs = require('fs');
const path = require('path');
const JSZip = require('jszip');
const P = require('../parse');
const RS = require('../review/sheet');

const TEMPLATE = path.join(__dirname, 'galley-proof-checklist.docx');

// ------------------------------------------------------------------ the form

// the questions as printed on the journal's form (PJPS Galley Proof Checklist, Dec 2026), in its order
const SECTIONS = [
  ['title', 'Title Page', [
    ['title-complete', "Are the title, authors' names, and affiliations accurate and complete?"],
    ['email', "Is the corresponding author's email address present in a valid format?"],
    ['title-abstract', 'Is the title aligned with the Abstract?']]],
  ['abstract', 'Abstract', [
    ['abs-headings', 'Are required structural subheadings (Background, Objectives, Methods, Results, Conclusion) present, except for narrative review articles?'],
    ['abs-background', 'Does the background establish the clinical problem before stating the knowledge gap?'],
    ['abs-words', 'Does the total Abstract word count comply strictly with the journal’s maximum character/word limit (e.g., ≤ 300 words)?'],
    ['abs-design', 'Is the specific experimental design mentioned in the abstract?'],
    ['abs-groups', 'Are the study group names mentioned in the abstract the same as those in other sections?'],
    ['abs-numbers', 'Do the data in the abstract results subsection match the main Results section?'],
    ['abs-text', 'Does the text in the abstract results subsection match the text of the main Results section?'],
    ['p-values', 'Is the symbol for p-values formatted strictly as lowercase, italicized "p" throughout the text, tables, and figure legends?'],
    ['liter', "Is the symbol for liter capitalized ('L', including prefixed units such as mL, μL, and L) consistently throughout the manuscript?"],
    ['italics', 'Are scientific/botanical names (genus and species, e.g., “Curcuma longa”), Latin phrases (e.g., “in vivo”, “in vitro”, “in silico”), genes/alleles, and other required terms italicized consistently?'],
    ['abbreviations', 'Are all abbreviations spelled out in full upon their first appearance?']]],
  ['keywords', 'Keywords', [
    ['keywords', 'Are keywords provided, with the first word capitalized, alphabetized, and separated by semicolons?'],
    ['kw-present', 'Are all keywords mentioned in the manuscript?']]],
  ['introduction', 'Introduction', [
    ['intro-gap', 'Does it identify knowledge gaps and objectives?'],
    ['ref-recency', 'Are references generally within the last 5 years unless they are seminal, foundational, methodologically specific, or the only available direct evidence for a fact?']]],
  ['methods', 'Materials and Methods', [
    ['chemicals', 'Are chemical/drug names, purity percentages, CAS numbers, Catalog numbers, trade names, and manufacturer locations (City, Country) fully specified?'],
    ['methods-abstract', 'Is the method section aligned with the abstract?'],
    ['criteria', 'Are inclusion and exclusion criteria clearly present?'],
    ['cell-lines', 'Are cell line authentication criteria included for cell studies?'],
    ['computational', 'Are database/tool names, version/release numbers, access dates, cutoffs, software/packages, and reproducibility details provided for computational studies?'],
    ['stat-software', 'Are the full statistical software name, version number, publisher, and country provided?']]],
  ['results', 'Results', [
    ['results-methods', 'Is the results section aligned with the materials and methods section?'],
    ['brackets', 'Are adjacent bracketed or parenthetical expressions combined into a single set separated by a semicolon (;), except when an abbreviation in brackets precedes a citation?'],
    ['variation', 'Are data variations reported consistently as Mean ± SD, Mean ± SEM, or Median (Range or IQR) across the text, tables, and figures?'],
    ['results-figures', 'Do the numerical values mentioned in the Results text align with the data shown in the figures, including supplementary figures if available?'],
    ['results-tables', 'Do the numerical values mentioned in the Results text align with the data shown in the tables, including supplementary tables if available?']]],
  ['figures', 'Figures', [
    ['fig-order', 'Are all figures cited in sequential numerical order (Fig. 1, Fig. 2...) without missing or misordered callouts in the text?'],
    ['fig-panels', 'Are panel labels (A/a, B/b, C/c, etc.) formatted in bold in the top-left corner of multi-panel figures and described in the corresponding figure captions?'],
    ['fig-captions', 'Does each figure caption define all abbreviations used and state the data format (e.g., mean ± SD), sample size, statistical test(s), and meaning of significance symbols?'],
    ['fig-axes', 'Do all figure units match the figure captions?'],
    ['fig-sharp', 'Are all figures sharp and free of blur or distortion?'],
    ['fig-trends', 'Do figure findings and trends align with the Results text?'],
    ['fig-scale', 'Do microscopy images include both scale bars and magnification?'],
    ['fig-tiff', 'Are all figures high-resolution images in TIFF format at 600 DPI?']]],
  ['tables', 'Tables', [
    ['table-order', 'Are all tables cited in sequential numerical order (Table 1, Table 2...) without missing or misordered callouts in the text?'],
    ['table-captions', 'Does each table have a numbered, descriptive title (Table 1: …), a header row naming its columns, and no empty columns or rows?'],
    ['table-footnotes', 'Does each table footnote define all abbreviations used and state the data format (e.g., mean ± SD), sample size, statistical test(s), and meaning of significance symbols?'],
    ['decimals', 'Is a consistent number of decimal places used within each given variable?']]],
  ['discussion', 'Discussion', [
    ['discussion-results', 'Is the discussion section aligned with the results section?'],
    ['limitations', 'Are limitations & future directions provided at the end of the discussion?']]],
  ['novelty', 'Novelty', [
    ['novelty', 'Is what is new in the conclusion clear against the five closest published papers (summarized in one or two sentences), and is the same conclusion not already published?']]],
  ['conclusion', 'Conclusion', [
    ['concl-discussion', 'Is the conclusion section aligned with the discussion section?'],
    ['concl-objectives', 'Does the Conclusion completely reflect the objectives?'],
    ['concl-novel', 'Does this study present a novel conclusion not previously reported in the literature?']]],
  ['declarations', 'Declarations', [
    ['declarations', 'Are Acknowledgments, Authors’ contributions, Funding, Data availability statement, Ethical approval, & Conflict of interest provided?'],
    ['trial-reg', 'If the study is a clinical trial, are its registration status (prospective or retrospective in a WHO Primary Registry such as ClinicalTrials.gov, ISRCTN, or IRCT), IRB/Ethics Committee approval number, and justification for any delayed registration clearly reported as applicable (or marked NA for non-trials)?'],
    ['screening', 'Do screening scores meet journal thresholds (Artificial Intelligence [AI] NMT 30%, Overall Similarity Index [SI] NMT 19%, and Individual SI NMT 5%)?'],
    ['paper-list', 'Do all author names match the Paper List exactly?']]],
  ['language', 'Language and Style', [
    ['pronouns', 'Have personal pronouns (I, we, our, us) been removed?'],
    ['duplicates', 'Has the text been checked to eliminate duplicate headings, repetitive text, or unfilled placeholders?'],
    ['word-count', 'Does the main text word count (excluding the abstract and bibliography) comply with PJPS article limits: original research (≤ 8,000 words), review (≤ 12,000 words), mini-review (≤ 4,000 words), case report (≤ 2,000 words), or perspective (≤ 4,000 words)?']]],
  ['checklist', 'Checklist', [
    ['reporting-checklist', 'Is the required reporting checklist attached (e.g., CONSORT, STROBE, ARRIVE, PRISMA)?'],
    ['chk-locations', 'Does each item list the main heading, subheading, and exact page number (e.g., Materials and Methods; Study design; page 2)?'],
    ['chk-excerpts', 'Does the location field include exact text excerpts copied directly from the manuscript?'],
    ['chk-subitems', 'Are all applicable checklist items and sub-items (a, b, c, etc.) addressed separately, supported by matching comments, and fully reported in the manuscript?'],
    ['chk-ethics', 'Does the Ethical Approval section mention the applicable reporting checklist (if required)?'],
    ['chk-na', 'Are all "Not applicable" items clearly justified, with no "Not reported" placeholders used?']]],
  ['supporting', 'Supporting Information', [
    ['supplementary', 'Are supplementary files, figures, and tables consistently cited (e.g., Fig. S1, Table S1)?'],
    ['supp-figures', 'Do the supplementary figures align with the text mentioned in the manuscript?'],
    ['supp-tables', 'Do the supplementary tables align with the text mentioned in the manuscript?']]],
  ['references', 'References', [
    ['journal-abbrev', 'Are the journal abbreviations correct according to PJPS guidelines?'],
    ['et-al', 'Is the Latin term "et al." italicized consistently?'],
    ['ref-letters', 'Are multiple papers by the same author in the same year distinguished using lowercase letters after the year (e.g., Smith et al., 2026a; Smith et al., 2026b), and are different authors sharing the same surname and year distinguished using their initials (e.g., Li X et al., 2026; Li H et al., 2026)?'],
    ['book-format', 'Are book/book-chapter references formatted in the required order: Chapter Author(s) (Year). Chapter Title. In: Book Editors (eds.), Book Title (Abbrev.), Edition, Publisher, City/Location, pp. Page Range?']]],
  ['integrity', 'Data integrity software', [
    ['int-m1', 'Is the manuscript free of findings in Module 1 (unverified/fabricated citations, retractions, broken links, predatory/hijacked journals, duplicate entries, excessive self-citation/PJPS citation patterns, regional journals marked "Not indexed", or references older than 5 years)?'],
    ['int-m2', 'Is the manuscript free of style deviations and unmatched entries in Module 2 (authors, year, title, journal abbreviation, volume/issue/pages, ordering, and a/b letters)?'],
    ['int-m3', 'Is the manuscript free of findings in Module 3 (in-text vs. reference-list mismatches, claims lacking support in cited sources, or abnormal citation patterns such as self-citation, stacking, or citation blocks)?'],
    ['int-m4', 'Is the manuscript free of integrity findings in Module 4 (tortured phrases, templates, similarity/AI flags, statistical/GRIM/value anomalies, missing pharmaceutical/ethics/trial details, or author/affiliation mismatches)?'],
    ['int-m5', 'Is the manuscript free of findings in Module 5 (duplicated/reused panels, rotated/mirrored/cropped/resized matches, overlapping regions, or internal cloning)?'],
    ['int-scribe', 'Is the manuscript free of findings in PJPS Scribe (language, grammar, medical/laboratory term confusions, units, drug/species names, and journal conventions)?'],
    ['int-review', 'Is the manuscript free of findings in the Preliminary Review Sheet (scope/novelty, article type, applicable reporting guideline checklist and flow diagram, and PJPS formatting requirements)?'],
    ['integrity', 'Are the data integrity software results satisfactory to proceed with the manuscript to the next step?']]]
];
const ITEMS = SECTIONS.flatMap(([sec, , items]) => items.map(([key, label]) => ({ key, label, section: sec })));
// every row of the printed form, in its order (the Word export ticks them by key)
const FORM_KEYS = ITEMS.map(i => i.key);

// each point's parameter (the Report's "Parameter" column) and what it targets (PJPS Galley Proof Checklist Details,
// Dec 2026): shown with the question, and given to the AI reading as the definition of the check
const PARAMS = {
  'title-complete': ["Title, authors' names, and affiliations", 'Metadata errors: misspelled author names, missing co-authors, wrong departmental/institutional affiliations, or mismatches with the submission portal.'],
  email: ["Corresponding author's email", 'Contact defects: invalid syntax, institutional typos, or no contact point for editorial proofs and post-publication queries.'],
  'title-abstract': ['Title alignment with Abstract', 'Internal scope inconsistency: a title promising outcomes, species, or study designs that contradict the Abstract.'],
  'abs-headings': ['Structural subheadings', 'Unstructured abstracts or missing mandatory sections (Background, Objectives, Methods, Results, Conclusion), except for narrative review articles.'],
  'abs-background': ['Clinical problem before knowledge gap', 'Logical narrative flaw: jumping straight to study aims without establishing the clinical/scientific relevance or what remains unknown.'],
  'abs-words': ['Abstract word count', 'Exceeding the 300-word ceiling, which causes indexing truncation in databases like PubMed.'],
  'abs-design': ['Experimental design in Abstract', 'Methodological opacity: not saying whether the study is randomized, observational, in vitro, in vivo, cross-sectional, or computational.'],
  'abs-groups': ['Study group name consistency', 'Every group label in the Abstract against its counterpart in the Materials and Methods, Results, tables and figures: wording, spelling, abbreviations, case, dose or intervention descriptions and arm order; mismatched, renamed, swapped or inconsistently abbreviated group names.'],
  'abs-numbers': ['Abstract Results data vs. main Results data', 'Sample sizes and group counts, primary values (means, medians, percentages, counts, rates, fold-changes, effect sizes), SD/SEM/IQR/ranges/CIs, test results and p-values, units and decimal rounding, group labels and endpoints, timeframes and doses: mismatched values, scales, directions or precision.'],
  'abs-text': ['Abstract Results text vs. main Results text', 'Narrative mismatches: a finding described in the Abstract as increasing, decreasing or significant when the main Results report a null effect or the opposite direction; over-stated claims; inconsistent group labels, doses, time points or outcome terms; findings added to or omitted from the Abstract.'],
  'p-values': ['Lowercase italicized p', 'Statistical notation errors: uppercase P, upright p, or inconsistent symbols across the text, tables and captions.'],
  liter: ["Capitalized liter ('L')", 'SI unit typography: lowercase l (confused with the numeral 1 or capital I) in ml, μl, l.'],
  italics: ['Italicization of Latin/binomial/gene names', 'Taxonomic and nomenclature errors: genus/species (Curcuma longa), Latin phrases (in vivo, in vitro, in silico) or gene symbols not in italics.'],
  abbreviations: ['Abbreviations spelled out at first appearance', 'Undefined acronyms, or the same abbreviation defined several times.'],
  keywords: ['Keyword formatting', 'Missing semicolons, uncapitalized first keyword, or non-alphabetical order.'],
  'kw-present': ['Keywords present in manuscript', 'Keywords that never appear in the title, abstract or body text.'],
  'intro-gap': ['Knowledge gaps and objectives', 'Literature summaries that fail to state what is missing in current evidence or the specific hypothesis/objective tested.'],
  'ref-recency': ['Reference recency (≤ 5 years)', 'Relying on obsolete literature when recent evidence exists.'],
  chemicals: ['Chemical/drug specifications', 'Reagent grade/purity, CAS/catalog numbers, trade names, or manufacturer city/country omitted.'],
  'methods-abstract': ['Methods aligned with Abstract', 'Study designs, cohorts, sample sizes, criteria, assays, techniques, doses, routes, durations, statistics or endpoints described in the Methods but omitted, contradicted or stated differently in the Abstract, and methods in the Abstract absent from the Methods.'],
  criteria: ['Inclusion and exclusion criteria', 'Missing or vague eligibility rules for human, animal, cell or sample-based studies: thresholds, age or sex ranges, exclusions, washout windows, sample quality cutoffs.'],
  'cell-lines': ['Cell line authentication', 'Unauthenticated or misidentified cell lines without STR profiling or source verification.'],
  computational: ['Computational tool reproducibility', 'Software versions, database release/access dates, cutoffs or parameters omitted.'],
  'stat-software': ['Statistical software details', 'Statistics without the exact software, version, publisher and country.'],
  'results-methods': ['Results aligned with Methods', 'Results, assays, subgroups, time points or endpoints never described in the Methods; planned outcomes missing from the Results; mismatched sample counts or conditions.'],
  brackets: ['Adjacent parenthetical expressions', '(Group A) (n = 10) instead of (Group A; n = 10), while keeping [Abbreviation] (Citation).'],
  variation: ['Consistent data variation format', 'Switching between SD and SEM, or mixing Mean ± SD and Median/IQR for the same variable.'],
  'results-figures': ['Results text vs. figures (including supplementary)', 'Values stated in the Results text that differ from or cannot be found in the figures: bar heights, points, error bars, fold changes, percentages, sample counts, axis scales, units, group order, time points.'],
  'results-tables': ['Results text vs. tables (including supplementary)', 'Values in the Results text against the main and supplementary tables (sample sizes, means, medians, percentages, counts, SD/SEM, CIs, p-values, units, decimals, row/column-to-arm mapping) and the tables’ own arithmetic (totals, percentages of n, differences, fold-changes, rounding, GRIM): mismatched values, calculation errors, swapped entries, missing supplementary tables.'],
  'fig-order': ['Sequential figure citation', 'Fig. 3 cited before Fig. 2, a figure number skipped, or a figure never cited.'],
  'fig-panels': ['Bold top-left panel labels', 'Missing, misordered, unbolded or undescribed panel letters (A, B, C).'],
  'fig-captions': ['Self-contained figure captions', 'Captions without abbreviation definitions, SD/SEM, n, statistical tests or significance thresholds.'],
  'fig-axes': ['Figure units matching captions', 'Axis labels in one unit (mg/mL) while the caption says another (μg/mL, %).'],
  'fig-sharp': ['Image sharpness and distortion', 'Pixelation, compression blur or stretched aspect ratios.'],
  'fig-trends': ['Figure trends matching Results text', 'The text claiming an increase, decrease, peak, plateau or significant difference that the figure does not show; misread dose-response or time-course curves; inconsistent group rankings.'],
  'fig-scale': ['Microscopy scale bars and magnification', 'Micrographs without scale bars or magnification.'],
  'fig-tiff': ['600 DPI TIFF resolution', 'Low-resolution JPEGs/PNGs that lose fine detail in typesetting.'],
  'table-order': ['Sequential table citation', 'Tables cited out of order or never cited.'],
  'table-captions': ['Table structure and completeness', 'Missing or unnumbered titles, vague captions, missing column headers, empty rows or columns, misaligned merged cells.'],
  'table-footnotes': ['Self-contained table footnotes', 'Tables without definitions of acronyms, SD/SEM, n, tests or significance symbols.'],
  decimals: ['Consistent decimal places', '12.456 next to 12.5 or 13 within the same variable.'],
  'discussion-results': ['Discussion aligned with Results', 'Mechanisms never tested, claims beyond the models, doses or cohorts studied, non-significant trends treated as proof, numbers from the Results repeated wrongly, exploratory findings presented as primary.'],
  limitations: ['Limitations and future directions', 'No acknowledgement of the study’s limitations at the end of the Discussion, boilerplate limitations, or no concrete future directions.'],
  novelty: ['Novelty against 5 closest papers', 'Incremental or redundant publication: the contribution not differentiated from the existing literature.'],
  'concl-discussion': ['Conclusion aligned with Discussion', 'New claims, mechanisms, recommendations or numbers in the Conclusion that the Discussion never established; contradicting its caveats; tentative points turned into certainties.'],
  'concl-objectives': ['Conclusion reflecting objectives', 'Aims, hypotheses or endpoints of the Introduction or Abstract left unanswered, or a Conclusion that drifts to goals never set.'],
  'concl-novel': ['Novel conclusion not previously reported', 'Established knowledge or previously reported findings presented as new.'],
  declarations: ['Mandatory ethical/transparency statements', 'Missing funding, conflict of interest, author contributions, data availability or ethics approval.'],
  'trial-reg': ['Clinical trial registration & IRB details', 'Unregistered trials, missing WHO Primary Registry IDs or IRB approval numbers, unexplained retrospective registration.'],
  screening: ['Similarity & AI screening thresholds', 'Exceeding the PJPS limits (AI > 30%, overall SI > 19%, single source > 5%).'],
  'paper-list': ['Author names matching Paper List', 'Name differences between the manuscript and the official submission records.'],
  pronouns: ['Removal of personal pronouns', 'First-person phrasing (I, we, our, us) instead of third-person scientific prose.'],
  duplicates: ['Duplicate headings, repetitive text, or placeholders', 'Leftover draft notes ([Insert p-value]), repeated paragraphs, duplicated section titles.'],
  'word-count': ['Main text word count limits', 'Exceeding the PJPS word limit for the article type.'],
  'reporting-checklist': ['Reporting checklist attached', 'Clinical, animal, observational or review manuscripts without the CONSORT, STROBE, ARRIVE or PRISMA checklist.'],
  'chk-locations': ['Exact heading, subheading, and page numbers', 'Vague checklist entries ("Methods") instead of exact manuscript coordinates.'],
  'chk-excerpts': ['Direct text excerpts in location field', 'Items claimed as reported when the manuscript text does not contain them.'],
  'chk-subitems': ['Sub-items addressed separately and aligned', 'Sub-items (a, b, c) skipped or merged, or mismatched comments.'],
  'chk-ethics': ['Ethical approval mentioning reporting checklist', 'The reporting guideline not named in the Ethical Approval statement where required.'],
  'chk-na': ['NA justifications and no "Not reported" placeholders', '"Not reported" used to hide missing steps, or "Not applicable" without a reason.'],
  supplementary: ['Consistent supplementary citations', 'Fig. S1 vs. Supplementary Figure 1, or supplementary files never cited.'],
  'supp-figures': ['Supplementary figures aligned with text', 'Claims in the manuscript contradicting the supplementary graphs or blots.'],
  'supp-tables': ['Supplementary tables aligned with text', 'Statistics in the manuscript contradicting the supplementary tables.'],
  'journal-abbrev': ['PJPS journal abbreviations', 'Full journal titles or non-standard abbreviations instead of the NLM/PJPS form.'],
  'et-al': ['Consistent italicization of et al.', '"et al." not in italics in the citations or the reference list.'],
  'ref-letters': ['Same-author/year (a, b) & same-surname/year initials', 'Two papers of one author and year without a/b, or two authors of the same surname and year without initials.'],
  'book-format': ['Book/book-chapter reference order', 'Book citations without editors, edition, publisher, place or page ranges.'],
  'int-m1': ['Module 1 (Check Bibliography)', 'Non-existent or AI-hallucinated references, retracted papers, dead links, predatory/hijacked journals, duplicates, self-citation excess, unindexed or outdated sources.'],
  'int-m2': ['Module 2 (Reference Style Check & PJPS Converter)', 'Missing DOIs, wrong volume/issue/pages, misordered entries, deviations from PJPS style.'],
  'int-m3': ['Module 3 (Citations Check)', 'Orphan or missing citations, citations that do not support the claim, citation stacking or blocks.'],
  'int-m4': ['Module 4 (Paper Mill Detection)', 'Tortured phrases, paper-mill templates, GRIM/statistical impossibilities, duplicated values, implausible doses, missing ethics/trial records, unverified ORCID/ROR.'],
  'int-m5': ['Module 5 (Image Integrity Detection)', 'Cloned bands, duplicated fields (rotated, mirrored, cropped, rescaled), overlapping panels, cross-manuscript reuse.'],
  'int-scribe': ['PJPS Scribe', 'Medical malapropisms, wrong drug/species names, unit typos, unsupported claims and grammatical errors.'],
  'int-review': ['Preliminary Review Sheet', 'Out of scope, missing reporting checklist or flow diagram, structural non-compliance, missing 600 DPI TIFF files.'],
  integrity: ['Overall software readiness', 'An unresolved scientific, ethical or technical red flag that blocks publication.']
};

// what must change for the answer to become Yes (the Report's "Corrective Action")
const FIX = {
  'title-complete': 'Complete the title page: every author’s full name, and each affiliation with department, institution, city and country; check the spelling against the submission system.',
  email: 'Give the corresponding author’s e-mail address in a valid form (name@domain), marked “Corresponding author”.',
  'title-abstract': 'Reword the title (or the Abstract) so both name the same subject, design, population and main finding.',
  'abs-headings': 'Structure the Abstract under Background, Objectives, Methods, Results and Conclusion.',
  'abs-background': 'Open the Background with the clinical or scientific problem, then state what remains unknown.',
  'abs-words': 'Shorten the Abstract to 300 words or fewer.',
  'abs-design': 'State the study design in the Abstract (e.g., randomized controlled, cross-sectional, in vivo, in vitro, in silico).',
  'abs-groups': 'Use the same group names in the Abstract as in the Methods, Results, tables and figures.',
  'abs-numbers': 'Correct the Abstract’s values so each one matches the main Results (or its tables) exactly, with the same rounding and units.',
  'abs-text': 'Make the Abstract’s Results statements agree with the main Results (direction, significance, groups, doses, time points); remove findings not in the Results.',
  'p-values': 'Write every p-value with a lowercase italic “p” in the text, tables and figure legends.',
  liter: 'Write the litre symbol as a capital L throughout (L, mL, μL, mg/mL, mmol/L).',
  italics: 'Italicise genus and species names, Latin phrases (in vivo, in vitro, in silico, in situ) and gene symbols everywhere they occur.',
  abbreviations: 'Spell out each abbreviation at its first use in the Abstract and again in the main text, then use only the abbreviation.',
  keywords: 'List the keywords in alphabetical order, each starting with a capital letter, separated by semicolons.',
  'kw-present': 'Replace keywords that never occur in the manuscript with terms used in the title, Abstract or text.',
  'intro-gap': 'State the knowledge gap and the study’s objective(s) at the end of the Introduction.',
  'ref-recency': 'Replace older references with evidence from the last five years, keeping only seminal, methodological or sole-evidence sources.',
  chemicals: 'Give each chemical/drug its purity or grade, CAS and catalogue numbers, and the manufacturer with city and country.',
  'methods-abstract': 'Align the Abstract’s Methods with the Materials and Methods (design, subjects, n, doses, routes, durations, assays, statistics).',
  criteria: 'State the inclusion and exclusion criteria (thresholds, age/sex or weight ranges, exclusions) in the Materials and Methods.',
  'cell-lines': 'Name the source of each cell line and state its authentication (STR profiling) and mycoplasma testing.',
  computational: 'Give the version or release of each tool and database, access dates, cut-off values and the parameters needed to reproduce the analysis.',
  'stat-software': 'Name the statistical software with its version, publisher and country (e.g., SPSS version 26, IBM Corp., Armonk, NY, USA).',
  'results-methods': 'Describe in the Methods every analysis reported in the Results, and report every outcome the Methods planned.',
  brackets: 'Combine adjacent brackets into one, separated by a semicolon, e.g. (Group A; n = 10).',
  variation: 'Report the variation in one way for each variable (Mean ± SD or Mean ± SEM, or Median with range/IQR) and say which in the text, tables and legends.',
  'results-figures': 'Correct the values in the Results text so they match the figures.',
  'results-tables': 'Correct the values in the Results text so they match the tables.',
  'fig-order': 'Cite every figure in the text in numerical order (Fig. 1, Fig. 2 …) and renumber figures as needed.',
  'fig-panels': 'Label each panel with a bold letter in its top-left corner and describe every panel in the caption.',
  'fig-captions': 'Complete each figure caption: define its abbreviations and state the data format (mean ± SD/SEM), n, the statistical test and the meaning of the significance symbols.',
  'fig-axes': 'Use the same quantities and units on the figure axes as in the captions and text.',
  'fig-sharp': 'Supply sharp, undistorted originals at full resolution.',
  'fig-trends': 'Make the Results text describe the trends the figures show (or correct the figures).',
  'fig-scale': 'Add a scale bar to each micrograph and state the magnification in its caption.',
  'fig-tiff': 'Supply every figure as a TIFF file at 600 dpi.',
  'table-order': 'Cite every table in the text in numerical order (Table 1, Table 2 …).',
  'table-captions': 'Give each table a numbered, descriptive title and a header row naming each column; remove empty rows and columns.',
  'table-footnotes': 'Add a footnote under each table defining its abbreviations and stating the data format, n, the statistical test and the significance symbols.',
  decimals: 'Use the same number of decimal places for all values of each variable.',
  'discussion-results': 'Limit the Discussion to what the Results show; mark untested mechanisms as hypotheses and correct any numbers repeated from the Results.',
  limitations: 'Add a paragraph at the end of the Discussion stating the study’s limitations and concrete future directions.',
  novelty: 'State in the Conclusion (one or two sentences) what the study adds to the closest published work.',
  'concl-discussion': 'Restrict the Conclusion to points established in the Discussion, keeping its caveats.',
  'concl-objectives': 'Answer each stated objective in the Conclusion.',
  'concl-novel': 'State what is new in the conclusion compared with the published literature, or present the finding as confirmatory.',
  declarations: 'Add the missing declarations (Acknowledgments, Authors’ contributions, Funding, Data availability, Ethical approval, Conflict of interest).',
  'trial-reg': 'Give the trial registry and number (prospective or retrospective, with the reason for late registration) and the ethics committee approval number.',
  screening: 'Revise the text until the AI score is at most 30%, the overall similarity at most 19% and every single source at most 5%.',
  'paper-list': 'Make the authors’ names identical to the Paper List (spelling, order, number of authors).',
  pronouns: 'Rewrite first-person sentences in the third person (e.g., “This study evaluated …”).',
  duplicates: 'Remove repeated headings and sentences and fill or delete every placeholder.',
  'word-count': 'Shorten the main text to the word limit of the article type.',
  'reporting-checklist': 'Attach the completed reporting checklist required for the article type.',
  'chk-locations': 'Give each checklist item its main heading, subheading and page number.',
  'chk-excerpts': 'Copy the exact manuscript text into each checklist item’s location field.',
  'chk-subitems': 'Answer each checklist item and sub-item (a, b, c …) separately, with its location and a matching comment.',
  'chk-ethics': 'Name the reporting guideline followed (e.g., ARRIVE, CONSORT) in the Ethical Approval statement.',
  'chk-na': 'Justify each “Not applicable” item and replace every “Not reported” with the reported text or a justification.',
  supplementary: 'Cite supplementary material in one form only: Fig. S1, Table S1.',
  'supp-figures': 'Make the text agree with the supplementary figures.',
  'supp-tables': 'Make the text agree with the supplementary tables.',
  'journal-abbrev': 'Abbreviate every journal name in the NLM/ISO form PJPS uses.',
  'et-al': 'Italicise every “et al.” in the citations and the reference list.',
  'ref-letters': 'Add a/b after the year for the same author and year, and initials for different authors with the same surname and year, in the citations and the list.',
  'book-format': 'Write book chapters as: Author(s) (Year). Chapter title. In: Editors (eds.), Book title, Edition, Publisher, City, pp. range.',
  'int-m1': 'Correct or replace the references flagged in Module 1.',
  'int-m2': 'Correct the reference style deviations listed in Module 2.',
  'int-m3': 'Resolve the citation mismatches and unsupported citations listed in Module 3.',
  'int-m4': 'Resolve the integrity signals listed in Module 4.',
  'int-m5': 'Explain or replace the figures flagged in Module 5.',
  'int-scribe': 'Correct the language findings listed in PJPS Scribe.',
  'int-review': 'Correct the points marked No in the Preliminary Review Sheet.',
  integrity: 'Resolve every data integrity finding above before the manuscript proceeds.'
};
// the parts of the manuscript a point is located in when its details quote nothing (cross-section points name both)
const PARTS = {
  'title-complete': ['title'], email: ['title'], 'title-abstract': ['title', 'abstract'], 'abs-headings': ['abstract'], 'abs-background': ['abstract'], 'abs-words': ['abstract'],
  'abs-design': ['abstract'], 'abs-groups': ['abstract', 'methods'], 'abs-numbers': ['abstract', 'results'], 'abs-text': ['abstract', 'results'], abbreviations: ['abstract'],
  keywords: ['keywords'], 'kw-present': ['keywords'], 'intro-gap': ['introduction'], 'ref-recency': ['references'], chemicals: ['methods'], 'methods-abstract': ['abstract', 'methods'],
  criteria: ['methods'], 'cell-lines': ['methods'], computational: ['methods'], 'stat-software': ['methods'], 'results-methods': ['methods', 'results'], variation: ['results'],
  'results-figures': ['results', 'figures'], 'results-tables': ['results', 'tables'], 'fig-order': ['figures'], 'fig-panels': ['figures'], 'fig-captions': ['figures'], 'fig-axes': ['figures'],
  'fig-sharp': ['figures'], 'fig-trends': ['results', 'figures'], 'fig-scale': ['figures'], 'fig-tiff': ['figures'], 'table-order': ['tables'], 'table-captions': ['tables'],
  'table-footnotes': ['tables'], decimals: ['tables'], 'discussion-results': ['results', 'discussion'], limitations: ['discussion'], novelty: ['conclusion'],
  'concl-discussion': ['discussion', 'conclusion'], 'concl-objectives': ['introduction', 'conclusion'], 'concl-novel': ['conclusion'], declarations: ['declarations'],
  'trial-reg': ['methods', 'declarations'], 'paper-list': ['title'], 'chk-ethics': ['declarations'], supplementary: ['results'], 'supp-figures': ['results'], 'supp-tables': ['results'],
  'journal-abbrev': ['references'], 'et-al': ['references'], 'ref-letters': ['references'], 'book-format': ['references']
};
// (Modules 2 and 3 are about the references, but stay with the data integrity points in the Report's order)
const LOCATED_IN = { 'int-m1': 'References (Full Screening Report, Module 1)', 'int-m2': 'References (Module 2)', 'int-m3': 'In-text citations and References (Module 3)' };
// the order of the Report: the manuscript's own order (Title, Abstract, Introduction, Methods, Results, Discussion,
// Conclusion ...), each point placed by the first part it is located in
// title words the abstract must name itself: the species, population and design (a title's "rats" is not covered by "mice")
const CRITICAL_TITLE = /^(?:rats?|mice|mouse|rabbits?|dogs?|cats?|sheep|goats?|cattle|poultry|broilers?|chickens?|zebrafish|children|paediatric|pediatric|adolescents?|women|men|infants?|neonates?|elderly|pregnan\w*|randomi[sz]ed|cross-sectional|cohort|case-control|retrospective|prospective|meta-analys[ie]s|systematic|qualitative)$/;
const PART_ORDER = ['title', 'abstract', 'keywords', 'introduction', 'methods', 'results', 'figures', 'tables', 'discussion', 'conclusion', 'declarations', 'references', 'checklist', 'whole', 'screening'];

// ------------------------------------------------------------------ helpers

const words = s => (String(s || '').match(/\S+/g) || []).length;
const clip = (s, n = 160) => { s = String(s || '').replace(/\s+/g, ' ').trim(); return s.length > n ? `${s.slice(0, n - 1)}…` : s; };
const uniq = a => [...new Set(a)];
const listOf = (a, n = 8) => `${a.slice(0, n).join('; ')}${a.length > n ? ` … and ${a.length - n} more` : ''}`;
/** The sentence around position i, as evidence */
function around(text, i, len = 0, max = 180) {
  const a = Math.max(0, text.lastIndexOf('.', i - 1) + 1, text.lastIndexOf('\n', i - 1) + 1, i - max / 2);
  const b = Math.min(text.length, i + len + max / 2);
  return clip(text.slice(a, b), max);
}
/** The numbers of a text by value ("1,547" -> 1547), for comparing values written differently */
function numbersIn(text) {
  const out = [];
  for (const m of String(text || '').matchAll(/(?<![\w.])\d{1,3}(?:,\d{3})+(?:\.\d+)?(?![\d])|(?<![\w.])\d+(?:\.\d+)?/g)) out.push(m[0].replace(/,/g, ''));
  return out;
}
/** x ("60.0%", "45.2") is among the numbers: the same value, or the same when rounded to the less precise of the two
 * ("45.23" in a table, "45.2" in the text) */
function hasNumber(x, nums) {
  const s = x.replace(/[%\s]/g, '');
  const v = Number(s), d = (s.split('.')[1] || '').length;
  return nums.some(n => {
    const w = Number(n), e = (n.split('.')[1] || '').length;
    if (w === v) return true;
    const p = Math.min(d, e);
    return p < Math.max(d, e) && p >= 1 && Math.abs(w - v) <= 0.5 * 10 ** -p + 1e-9;
  });
}
/** The answers' wording for the journal: no "(read by AI)", "(the editor checks)" or "Ask the authors for" (18 Dec 2026) */
const plain = s => String(s || '')
  .replace(/\s*\((?:species )?read by AI(?: too)?(, minor)?\)/gi, (m, minor) => (minor ? ' (minor)' : ''))
  .replace(/\s*\(the editor (?:checks|compares)\)/gi, '')
  .replace(/\s*(?:[:;,–-]\s*)?(?:or\s+)?the editor (?:checks|compares)\b[^.;•]*/gi, '')
  .replace(/\bAsk the authors for\s+/g, 'Send ').replace(/\bask the authors for\s+/g, 'send ');
const ans = (value, evidence, details = [], how = 'auto') => ({ value, auto: value, evidence: clip(plain(evidence), 600), details: details.slice(0, 25).map(d => clip(plain(d), 300)), how });
const COUNTRIES = /\b(?:USA|U\.S\.A\.?|United States|UK|U\.K\.|United Kingdom|England|Germany|France|Italy|Spain|Switzerland|Netherlands|Belgium|Sweden|Denmark|Norway|Finland|Austria|Ireland|Poland|Czech Republic|Hungary|Portugal|Greece|Turkey|T[üu]rkiye|Israel|Iran|Iraq|Saudi Arabia|UAE|United Arab Emirates|Qatar|Kuwait|Egypt|Nigeria|South Africa|Kenya|India|Pakistan|Bangladesh|Sri Lanka|Nepal|China|P\.?\s?R\.?\s?China|Japan|Korea|Republic of Korea|Taiwan|Hong Kong|Singapore|Malaysia|Thailand|Indonesia|Vietnam|Philippines|Australia|New Zealand|Canada|Mexico|Brazil|Argentina|Chile|Colombia|Russia|Ukraine)\b/;

// ------------------------------------------------------------------ the Word file: runs with their formatting, tables

const decodeXml = s => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
// Symbol-font characters (<w:sym w:char="F0B1"/>): ± ≤ ≥ × and the Greek letters written with the Symbol font
const SYMBOL = { B1: '±', A3: '≤', B3: '≥', B4: '×', 61: 'α', 62: 'β', 63: 'χ', 64: 'δ', 67: 'γ', '6B': 'κ', '6D': 'μ', 70: 'π', 73: 'σ' };
const symChar = c => SYMBOL[String(c || '').toUpperCase().replace(/^F0/, '')] || ' ';
/** Italic set in run properties: true, false (switched off) or undefined (not said) */
const italicOf = pr => (/<w:i\s+w:val="(?:0|false|off)"/.test(pr) ? false : /<w:i(?:\s+w:val="(?:1|true|on)")?\s*\/>|<w:i>/.test(pr) ? true : undefined);
/**
 * The italics of the Word styles (word/styles.xml): { char: styleId -> bool, para: styleId -> bool, def: bool }, each
 * style with what it inherits (w:basedOn). A reference list or a citation style ("Emphasis") italicises "et al." without
 * any italic in the run itself (G.P-15809, 4 Dec 2026: 19 italic "et al." reported as not italic)
 */
function stylesOf(xml) {
  const out = { char: {}, para: {}, def: italicOf((String(xml || '').match(/<w:rPrDefault>[\s\S]*?<\/w:rPrDefault>/) || [''])[0]) || false };
  const raw = {};
  for (const m of String(xml || '').matchAll(/<w:style\b([^>]*)>([\s\S]*?)<\/w:style>/g)) {
    const id = (m[1].match(/w:styleId="([^"]+)"/) || [])[1];
    if (!id) continue;
    raw[id] = { type: (m[1].match(/w:type="([^"]+)"/) || [])[1], based: (m[2].match(/<w:basedOn\s+w:val="([^"]+)"/) || [])[1], it: italicOf((m[2].match(/<w:rPr>[\s\S]*?<\/w:rPr>/) || [''])[0]) };
  }
  const resolve = (id, depth = 0) => { const s = raw[id]; if (!s || depth > 10) return undefined; return s.it !== undefined ? s.it : resolve(s.based, depth + 1); };
  for (const [id, s] of Object.entries(raw)) { const v = resolve(id); if (v !== undefined) (s.type === 'character' ? out.char : out.para)[id] = v; }
  return out;
}
/** A paragraph's text with an italic flag per character (direct formatting, else the run's character style, else the
 * paragraph's style, else the document default) */
function paraOf(xml, styles = null) {
  let text = '', ital = [];
  const pStyle = (xml.match(/<w:pPr>[\s\S]*?<w:pStyle\s+w:val="([^"]+)"/) || [])[1];
  const fromPara = styles ? styles.para[pStyle] ?? styles.def : false;
  for (const r of xml.match(/<w:r[ >][\s\S]*?<\/w:r>/g) || []) {
    const pr = (r.match(/<w:rPr>[\s\S]*?<\/w:rPr>/) || [''])[0];
    const rStyle = (pr.match(/<w:rStyle\s+w:val="([^"]+)"/) || [])[1];
    const it = italicOf(pr) ?? (styles && rStyle ? styles.char[rStyle] : undefined) ?? fromPara;
    for (const m of r.matchAll(/<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>|<w:tab\/>|<w:br\/>|<w:noBreakHyphen\/>|<w:sym\b[^>]*?w:char="([0-9A-Fa-f]+)"[^>]*\/>/g)) {
      const t = m[1] !== undefined ? decodeXml(m[1]) : m[2] ? symChar(m[2]) : m[0] === '<w:noBreakHyphen/>' ? '-' : ' ';
      text += t;
      for (let k = 0; k < t.length; k++) ital.push(!!it);
    }
  }
  return { text, ital };
}
/**
 * A Word chart (word/charts/chartN.xml, or a newer chartEx): its kind, title, axis titles and every series with the
 * values Word keeps with it (the cache of the chart's data sheet), error bars and data labels. -> { kind, title,
 * xTitle, yTitle, series: [{ name, cats, vals, errs }], labels } or null
 */
function readChart(xml) {
  if (!xml) return null;
  const txt = s => decodeXml((String(s || '').match(/<a:t>[^<]*<\/a:t>|<c:v>[^<]*<\/c:v>|<cx:v>[^<]*<\/cx:v>/g) || []).map(t => t.replace(/<[^>]+>/g, '')).join('')).replace(/\s+/g, ' ').trim();
  const pts = s => {
    const out = [];
    for (const m of String(s || '').matchAll(/<c:pt\b[^>]*\bidx="(\d+)"[^>]*>\s*<c:v>([^<]*)<\/c:v>|<cx:pt\b[^>]*\bidx="(\d+)"[^>]*>([^<]*)<\/cx:pt>/g)) out[+(m[1] ?? m[3])] = decodeXml(m[2] ?? m[4]).trim();
    return Array.from(out, v => v ?? '');
  };
  const titleOf = s => { const t = (String(s || '').match(/<(?:c|cx):title>([\s\S]*?)<\/(?:c|cx):title>/) || [])[1]; return t ? txt(t) : ''; };
  const plot = (xml.match(/<c:plotArea>([\s\S]*?)<\/c:plotArea>/) || [])[1] || xml;
  const kind = ((plot.match(/<c:(bar|bar3D|line|line3D|scatter|pie|pie3D|doughnut|area|area3D|radar|bubble|stock)Chart>/) || [])[1] || (/<cx:chart/.test(xml) ? 'chartex' : 'chart')).replace(/3D$/, '');
  const bar = (plot.match(/<c:barDir val="(\w+)"/) || [])[1];
  const series = (plot.match(/<c:ser>[\s\S]*?<\/c:ser>|<cx:series\b[\s\S]*?<\/cx:series>/g) || []).map(s => {
    const name = txt((s.match(/<(?:c|cx):tx>([\s\S]*?)<\/(?:c|cx):tx>/) || [])[1]);
    const cats = pts((s.match(/<c:(?:cat|xVal)>([\s\S]*?)<\/c:(?:cat|xVal)>/) || [])[1]);
    const vals = pts((s.match(/<c:(?:val|yVal)>([\s\S]*?)<\/c:(?:val|yVal)>/) || [])[1] || (/<cx:series/.test(s) ? s : ''));
    const eb = (s.match(/<c:errBars>([\s\S]*?)<\/c:errBars>/) || [])[1] || '';
    const errs = pts((eb.match(/<c:plus>([\s\S]*?)<\/c:plus>/) || [])[1]);
    const fixed = (eb.match(/<c:val val="([\d.]+)"/) || [])[1];
    return { name, cats, vals: vals.filter(v => v !== ''), errs: errs.length ? errs : fixed ? [fixed] : [] };
  });
  // the axes' titles: the value axis is the Y axis of a column chart, the X axis of a bar chart (bars drawn sideways)
  const axes = (plot.match(/<c:(?:valAx|catAx|dateAx|serAx)>[\s\S]*?<\/c:(?:valAx|catAx|dateAx|serAx)>/g) || []).map(a => ({ val: a.startsWith('<c:valAx'), pos: (a.match(/<c:axPos val="(\w)"/) || [])[1], title: titleOf(a) }));
  const vertical = axes.find(a => a.pos === 'l' || a.pos === 'r'), horizontal = axes.find(a => a.pos === 'b' || a.pos === 't');
  const yTitle = vertical?.title || (bar === 'bar' ? axes.find(a => !a.val)?.title : axes.find(a => a.val)?.title) || '';
  const xTitle = horizontal?.title || (bar === 'bar' ? axes.find(a => a.val)?.title : axes.find(a => !a.val)?.title) || '';
  const chartTitle = titleOf((xml.match(/<c:chart>([\s\S]*?)<c:plotArea>/) || [])[1]);
  const labels = /<c:showVal val="1"\/>/.test(plot);
  return series.length ? { kind: bar === 'bar' ? 'bar' : kind === 'bar' ? 'column' : kind, title: chartTitle, xTitle, yTitle, series, labels } : null;
}
/** Paragraphs (in order, tables marked) and tables of a .docx: { paras: [{ text, ital, table? }], tables: [{ rows, before, after }] } */
async function readDocx(buffer, filename = '') {
  if (!buffer || !(/\.docx$/i.test(filename) || (buffer[0] === 0x50 && buffer[1] === 0x4b))) return null;
  try {
    const z = await JSZip.loadAsync(buffer);
    const xml = await z.file('word/document.xml')?.async('string');
    if (!xml) return null;
    // a text box's paragraphs and tables (the title page's "*Corresponding author" box, a table or caption placed in a
    // frame) are read where the box stands; its VML copy for old Word versions (mc:Fallback) is left out
    const body = ((xml.match(/<w:body>([\s\S]*)<\/w:body>/) || [])[1] || xml)
      .replace(/<mc:Fallback>[\s\S]*?<\/mc:Fallback>/g, '')
      .replace(/<w:txbxContent>([\s\S]*?)<\/w:txbxContent>/g, '</w:p>$1<w:p>');
    const styles = stylesOf(await z.file('word/styles.xml')?.async('string'));
    // the pictures: each one's file (word/media/...) and printed width, at the paragraph it stands in
    const rels = (await z.file('word/_rels/document.xml.rels')?.async('string')) || '';
    const target = {};
    for (const m of rels.matchAll(/<Relationship\b[^>]*>/g)) {
      const id = (m[0].match(/\bId="([^"]+)"/) || [])[1], t = (m[0].match(/\bTarget="([^"]+)"/) || [])[1];
      if (id && t && !/TargetMode="External"/.test(m[0])) target[id] = `word/${t.replace(/^\/?(?:word\/)?/, '')}`;
    }
    const pics = [];
    const picsOf = (x, at) => {
      // DrawingML pictures (each picture of a group: a figure's panels grouped into one drawing), older VML pictures,
      // embedded objects (a chart or graph pasted as an object: its preview) and Word's own charts (their data)
      const UNIT = { pt: 1 / 72, in: 1, cm: 1 / 2.54, mm: 1 / 25.4, px: 1 / 96 };
      for (const d of x.match(/<w:drawing\b[^>]*>[\s\S]*?<\/w:drawing>|<w:pict\b[^>]*>[\s\S]*?<\/w:pict>|<w:object\b[^>]*>[\s\S]*?<\/w:object>/g) || []) {
        const cx = +((d.match(/<wp:extent\b[^>]*\bcx="(\d+)"/) || [])[1] || 0);
        const w = d.match(/\bwidth:\s*([\d.]+)\s*(pt|in|cm|mm|px)/);
        const whole = cx ? cx / 914400 : w ? +w[1] * UNIT[w[2]] : null;
        const parts = d.match(/<pic:pic\b[\s\S]*?<\/pic:pic>/g) || [];
        if (parts.length > 1) {
          for (const p of parts) {
            const id = (p.match(/<a:blip\b[^>]*\br:embed="([^"]+)"/) || [])[1];
            const pcx = +((p.match(/<a:ext\b[^>]*\bcx="(\d+)"/) || [])[1] || 0);
            if (id && target[id]) pics.push({ at, file: target[id], inches: pcx ? pcx / 914400 : whole });
          }
          continue;
        }
        const chart = (d.match(/<(?:c|cx):chart\b[^>]*\br:id="([^"]+)"/) || [])[1];
        if (chart && target[chart]) { pics.push({ at, file: target[chart], inches: whole, chart: true }); continue; }
        const id = (d.match(/<a:blip\b[^>]*\br:embed="([^"]+)"/) || d.match(/<v:imagedata\b[^>]*\br:id="([^"]+)"/) || [])[1];
        if (id && target[id]) pics.push({ at, file: target[id], inches: whole });
      }
    };
    const paras = [], tables = [];
    // the page each paragraph starts on, for the Report's locations: Word's own page breaks as last laid out
    // (w:lastRenderedPageBreak) when the file keeps them, else the typed page breaks and about 450 words a page
    const rendered = /<w:lastRenderedPageBreak\/>/.test(body);
    let page = 1, onPage = 0;
    const paged = (x, q) => {
      if (/<w:pageBreakBefore(?:\s+w:val="(?:1|true|on)")?\s*\/>/.test(x) && (onPage || paras.length)) { page++; onPage = 0; }
      q.page = page;
      const breaks = rendered ? (x.match(/<w:lastRenderedPageBreak\/>/g) || []).length : (x.match(/<w:br\s+w:type="page"\s*\/>/g) || []).length;
      if (breaks) { page += breaks; onPage = 0; }
      else if (!rendered) { onPage += words(q.text); if (onPage >= 450) { page++; onPage = 0; } }
      return q;
    };
    // top level: paragraphs and tables in order
    const re = /<w:tbl>[\s\S]*?<\/w:tbl>|<w:p[ >][\s\S]*?<\/w:p>/g;
    for (const m of body.matchAll(re)) {
      if (m[0].startsWith('<w:tbl>')) {
        // a merged cell (w:gridSpan) keeps the columns under it: its text, then empty cells it covers (spans: its width),
        // so a header "No | Factor" over five columns stands over them (10 Dec 2026: headers shifted left)
        const spans = [];
        const rows = (m[0].match(/<w:tr[ >][\s\S]*?<\/w:tr>/g) || []).map(tr => {
          const row = [], span = [];
          for (const tc of tr.match(/<w:tc>[\s\S]*?<\/w:tc>/g) || []) {
            const n = Math.min(20, Math.max(1, +((tc.match(/<w:gridSpan\s+w:val="(\d+)"/) || [])[1] || 1)));
            row.push((tc.match(/<w:p[ >][\s\S]*?<\/w:p>/g) || []).map(p => paraOf(p, styles).text).join(' ').trim());
            span.push(n);
            for (let k = 1; k < n; k++) { row.push(''); span.push(0); }
          }
          spans.push(span);
          return row;
        });
        tables.push({ rows, spans: spans.some(s => s.some(n => n !== 1)) ? spans : null, at: paras.length });
        // the cells' paragraphs count for the formatting checks too (p-values and "et al." in tables); a figure placed in
        // a table cell is a picture there
        for (const p of m[0].match(/<w:p[ >][\s\S]*?<\/w:p>/g) || []) { picsOf(p, paras.length); const q = paged(p, paraOf(p, styles)); if (q.text.trim()) paras.push({ ...q, table: tables.length }); }
      } else {
        picsOf(m[0], paras.length);
        paras.push(paged(m[0], paraOf(m[0], styles)));
      }
    }
    describeTables(paras, tables);
    // e-mail addresses in the footnotes, end notes and page headers (a title-page footnote "*Corresponding author: ...")
    const notes = [];
    for (const f of Object.keys(z.files).filter(n => /^word\/(?:footnotes|endnotes|header\d*|footer\d*)\.xml$/.test(n))) {
      for (const p of (await z.file(f).async('string')).match(/<w:p[ >][\s\S]*?<\/w:p>/g) || []) { const q = paraOf(p, styles).text.trim(); if (q) notes.push(q); }
    }
    return { paras, tables, notes, pics, media: file => z.file(file)?.async('nodebuffer'), formatting: true, pages: rendered ? 'word' : 'estimated' };
  } catch (e) { return null; }
}
/** An old Word file (.doc): its text, its text boxes (the title page's corresponding-author box, tables and captions in
 * frames: 3 Dec 2026, G.P-16273 answered "no e-mail", "no captions" and found none of its 7 tables) and its notes. Each
 * table row comes as "cell⇥cell⇥" (the cell marks); a cell's second paragraph as a line of its own before the rest of
 * the row. No formatting: italics are not known here */
async function readDoc(buffer) {
  if (!buffer || !(buffer[0] === 0xd0 && buffer[1] === 0xcf && buffer[2] === 0x11 && buffer[3] === 0xe0)) return null;
  try {
    const WordExtractor = require('word-extractor');
    const d = await new WordExtractor().extract(buffer);
    const norm = s => String(s || '').replace(/[\u001e‑]/g, '-').replace(/[\u0000-\u0008\u001f]/g, '').replace(/\r\n?/g, '\n');
    const bodyLines = norm(d.getBody()).split('\n');
    const boxes = norm(d.getTextboxes({ includeHeadersAndFooters: false }));
    const isRow = l => /\t[  ]*$/.test(l);
    const paras = [], tables = [];
    let cur = null;
    const close = () => {
      if (!cur) return;
      // a table of one row or one column is a layout box, not a table: its lines are text
      if (cur.rows.length >= 2 && cur.rows.some(r => r.length >= 2)) { tables.push({ rows: cur.rows, at: cur.at, inBody: cur.inBody, glued: !!cur.glued }); for (const i of cur.paras) paras[i].table = tables.length; }
      cur = null;
    };
    const lines = [...bodyLines.map(text => ({ text, inBody: true })), { text: '', inBody: false }, ...boxes.split('\n').map(text => ({ text, inBody: false }))];
    for (let i = 0; i < lines.length; i++) {
      const l = lines[i].text;
      if (!isRow(l)) {
        // the paragraphs of a cell that goes on in a later line ("Surgery" ⏎ "⇥"; "A⇥first line" ⏎ "second⇥B⇥"), and a
        // merged cell's paragraphs and blank lines between two rows ("…⇥" ⏎ "" ⏎ "0.01*" ⏎ "⇥" ⏎ "⇥⇥PR⇥…⇥"): up to three
        // short lines before the next row belong to it
        const frag = x => !TABLE_CAP.test(x.trim()) && (x.length < 120 || (x.includes('\t') && x.length < 300));
        if ((cur || l.includes('\t')) && frag(l)) {
          let j = i + 1;
          while (j < lines.length && j <= i + 3 && !isRow(lines[j].text) && frag(lines[j].text)) j++;
          if (j < lines.length && j <= i + 3 && isRow(lines[j].text)) {
            lines[j].text = [...lines.slice(i, j).map(x => x.text), lines[j].text].filter(x => x.trim()).join(' ');
            i = j - 1;
            continue;
          }
        }
        // rows that came out glued together, the footnote after the last cell ("…⇥⇥Low⇥3⇥…⇥⇥TILs: Tumor-infiltrating …"):
        // the table is kept for its title and footnote, its rows are not split (glued: no checks of its values)
        if (cur && (l.match(/\t/g) || []).length >= 8) {
          const cut = l.lastIndexOf('\t');
          const cells = l.slice(0, cut).split('\t').map(c => c.trim());
          cur.rows.push(cells);
          cur.glued = true;
          cur.paras.push(paras.length);
          paras.push({ text: cells.join(' ').trim(), ital: [] });
          close();
          if (l.slice(cut + 1).trim()) paras.push({ text: l.slice(cut + 1), ital: [] });
          continue;
        }
        close();
        paras.push({ text: l, ital: [] });
        continue;
      }
      const cells = l.replace(/\t[  ]*$/, '').split('\t').map(c => c.trim());
      if (!cur) cur = { rows: [], paras: [], at: paras.length, inBody: lines[i].inBody };
      cur.rows.push(cells);
      cur.paras.push(paras.length);
      paras.push({ text: cells.join(' ').trim(), ital: [] });
    }
    close();
    describeTables(paras, tables);
    const notes = [d.getFootnotes(), d.getEndnotes(), d.getHeaders(), boxes, d.getTextboxes({ includeBody: false })]
      .map(norm).join('\n').split('\n').map(s => s.replace(/\t/g, ' ').trim()).filter(Boolean);
    return { paras, tables, notes, formatting: false };
  } catch (e) { return null; }
}
/** The caption before each table (or, failing that, right after it), its footnotes after it and its number */
function describeTables(paras, tables) {
  for (const [k, t] of tables.entries()) {
    const own = paras.findIndex(p => p.table === k + 1);
    const end = own < 0 ? -1 : paras.findIndex((p, i) => i > own && p.table !== k + 1);
    const before = paras.slice(Math.max(0, own - 3), own).filter(p => !p.table && p.text.trim()).map(p => p.text.trim());
    const nextText = end > 0 ? paras.slice(end, end + 2).filter(p => !p.table).map(p => p.text.trim()) : [];
    t.caption = [...before].reverse().find(x => TABLE_CAP.test(x)) || nextText.find(x => TABLE_CAP.test(x)) || before[before.length - 1] || '';
    const after = [];
    for (let i = end; i > 0 && i < paras.length; i++) {
      const p = paras[i];
      if (p.table) break;
      const x = p.text.trim();
      if (!x) { if (after.length) break; continue; }
      if (x === t.caption) continue;
      if (!isFootnote(x) || after.length >= 4) break;
      after.push(x);
    }
    t.footnote = after.join(' ');
    // the number from its caption: "Table S1" is supplementary, a box without a "Table n" caption (abbreviations) has none
    const cm = t.caption.match(TABLE_CAP);
    t.supplementary = !!(cm && cm[1]);
    t.number = cm && !cm[1] ? +cm[2] : null;
  }
}
const TABLE_CAP = /^table\s*(S)?\s*(\d+)\b/i;
/** A table's footnote: a short note under it ("Values are mean ± SD", "*p < 0.05", "ALT: alanine aminotransferase"),
 * not the next paragraph of the text or a heading ("2.4 Selection of ...", "Molecular docking against MexB ...") */
function isFootnote(x) {
  if (x.length > 600 || /^(?:table|fig(?:ure)?\.?)\s*S?\d+/i.test(x) || /^\d+(?:\.\d+)+\.?\s+[A-Z]/.test(x)) return false;
  if (/^(?:notes?|abbreviations?|key|source|legend|data (?:are|were|is)|values?|results? (?:are|were)|each value|all values|mean|n\s*=|[*#†‡§¶]|[a-e]\s*[,:]|\(?[a-e]\)?\s+[A-Z]|significan|p\s*[<≤=]|statistic|NS\b|ND\b|\w{1,10}\s*[:=]\s*\w)/i.test(x)) return true;
  // a run of definitions ("ALT, alanine aminotransferase; AST, ...") or the statistics the note explains
  return x.length < 300 && ((x.match(/;/g) || []).length >= 2 || /±|\bSD\b|\bSEM\b|\bp\s*[<≤]|\bn\s*=\s*\d|ANOVA|t-test|significant/i.test(x)) && !/\b(?:Table|Fig(?:ure)?\.?)\s*\d+\b/.test(x);
}

// ------------------------------------------------------------------ the manuscript's parts

function sectionsOf(text) {
  const heads = RS.headings(text);
  const at = key => heads.find(h => h.key === key);
  const part = key => {
    const h = at(key);
    if (!h) return '';
    const next = heads.find(x => x.start > h.start && x.key !== key);
    return text.slice(h.start + h.line.length, next ? next.start : text.length).trim();
  };
  return { heads, at, part };
}
/** The captions of the figures: paragraphs starting "Fig. n" / "Figure n" */
function figureCaptions(lines) {
  const out = [];
  for (const [i, l] of lines.entries()) {
    // "Fig. 1.", "Figure 2:", "Fig. 3c-6f." (one caption for Figs. 3-6), "Figures 7-9."
    const m = l.match(/^\s*(?:[Ff]ig(?:ure)?s?|FIG(?:URE)?S?)\.?\s*(\d+)([a-z]{0,2}|[A-Z](?=[\s.:–-]))(?:\s*[-–]\s*(\d+)[A-Za-z]{0,2})?\s*[.:–\-)|]?\s*(.*)$/);
    if (!m) continue;
    let rest = m[4];
    // the label on a line of its own ("Figure 1" ⏎ "Effect of ..."): the caption is the next line
    if (!rest.trim()) {
      const next = lines.slice(i + 1, i + 3).map(x => String(x || '').trim()).find(Boolean) || '';
      if (next.length > 15 && !/^(?:fig(?:ure)?s?\.?|table)\s*S?\d/i.test(next)) rest = next;
    }
    // a sentence of the text that starts with the figure ("Fig. 10j illustrates the interaction ...") is not its caption
    if (rest.length <= 8 || /^(?:shows?|showed|illustrates?|demonstrates?|presents?|depicts?|displays?|summari[sz]es?|compares?|indicates?|reveals?|represents?|provides?|confirms?|highlights?|was|were|is|are|also|further|clearly|in|and)\b/i.test(rest)) continue;
    const a = +m[1], b = m[3] ? +m[3] : a;
    out.push({ n: a, to: b >= a && b - a < 20 ? b : a, text: l.trim(), body: rest.trim() });
  }
  // one caption per number (the first, a figure's later mention in a sentence is not a caption)
  const seen = new Set();
  return out.filter(c => !seen.has(c.n) && seen.add(c.n));
}
/** The numbers called out in the text, in the order of their first mention ("Fig. 1", "Figs. 2 and 3", "Fig. 4A-C",
 * "Figures 5-7", "table 1"); "Supplementary Figure 1" / "Fig. S1" are the supplementary material's, not counted here */
function callouts(text, kind) {
  const re = kind === 'fig'
    ? /(?<!Supplementary\s|Suppl\.\s|Supplemental\s)\b[Ff]ig(?:ure)?s?\.?\s*((?:\d+[A-Za-z]?(?:\s*[-–]\s*[A-Za-z])?(?:\s*(?:,|and|&|[-–]|to)\s*)?)+)/g
    : /(?<!Supplementary\s|Suppl\.\s|Supplemental\s)\b[Tt]ables?\s*((?:\d+(?:\s*(?:,|and|&|[-–]|to)\s*)?)+)/g;
  const order = [];
  for (const m of text.matchAll(re)) {
    const s = m[1];
    const nums = [];
    for (const r of s.matchAll(/(\d+)[A-Za-z]?\s*(?:([-–]|to)\s*(\d+))?/g)) {
      const a = +r[1], b = r[3] ? +r[3] : a;
      if (b >= a && b - a < 20) for (let k = a; k <= b; k++) nums.push(k); else nums.push(a);
    }
    for (const n of nums) if (!order.includes(n)) order.push(n);
  }
  return order;
}
/** groups: the numbers sharing one caption ("Fig. 3c-6f": [3, 4, 5, 6]): citing one of them cites the group */
function orderCheck(order, numbered, kind, groups = []) {
  const label = kind === 'fig' ? 'Fig.' : 'Table';
  const groupOf = n => groups.find(g => g.includes(n));
  // a cited figure stands for its whole group: the group's numbers count as cited, in order, at that point
  const seq = [];
  for (const n of order) for (const k of groupOf(n) || [n]) if (!seq.includes(k)) seq.push(k);
  order = seq;
  const problems = [];
  let max = 0;
  for (const n of order) {
    if (n > max + 1) problems.push(`${label} ${n} is first cited before ${label} ${max + 1}`);
    max = Math.max(max, n);
  }
  const missingCallouts = numbered.filter(n => !order.includes(n));
  const noCaption = order.filter(n => numbered.length && !numbered.includes(n));
  if (missingCallouts.length) problems.push(`never cited in the text: ${missingCallouts.map(n => `${label} ${n}`).join(', ')}`);
  if (noCaption.length) problems.push(`cited but no ${kind === 'fig' ? 'figure caption' : 'table'} found: ${noCaption.map(n => `${label} ${n}`).join(', ')}`);
  const all = uniq([...order, ...numbered]).sort((a, b) => a - b);
  const gaps = [];
  for (let k = 1; k <= (all[all.length - 1] || 0); k++) if (!all.includes(k)) gaps.push(k);
  if (gaps.length) problems.push(`numbers skipped: ${gaps.map(n => `${label} ${n}`).join(', ')}`);
  return problems;
}

// abbreviations everyone knows, units and chemical symbols: not asked to be spelled out
const ELEMENTS = new Set('H He Li Be B C N O F Ne Na Mg Al Si P S Cl Ar K Ca Sc Ti V Cr Mn Fe Co Ni Cu Zn Ga Ge As Se Br Kr Rb Sr Y Zr Nb Mo Tc Ru Rh Pd Ag Cd In Sn Sb Te I Xe Cs Ba La Ce Pt Au Hg Pb Bi Gd'.split(' '));
/** A chemical formula (ZnO, NaCl, CO2, Fe3O4, Zn-O): element symbols only, with a two-letter element or a digit in it */
function isFormula(t) {
  const s = t.replace(/[-–]/g, '');
  const p = s.match(/[A-Z][a-z]?\d*/g) || [];
  return p.join('') === s && p.every(x => ELEMENTS.has(x.replace(/\d+/, ''))) && (/\d/.test(s) || p.some(x => /[a-z]/.test(x)));
}
/** An abbreviation as written, without a plural "s" ("RBCs" -> "RBC", not "UV-Vis" -> "UV-Vi") or a hyphenated word after
 * it ("PT-based" -> "PT") */
const abbrToken = t => t.replace(/-[a-z].*$/, '').replace(/(?<=[A-Z0-9])s$/, '');
const COMMON_ABBR = new Set(('DNA RNA mRNA miRNA cDNA PCR USA UK EU WHO FDA ANOVA SPSS SD SEM SE CI OR HR IQR BMI HIV AIDS COVID UV IR NMR LC MS GC ' +
  'ISO IUPAC USP BP NaCl HCl NaOH KCl KOH CO2 O2 H2O H2O2 ATP ADP NADH NADPH NAD AM PM II III IV VI VII VIII IX XI XII PJPS CAS ' +
  'RPM ID CEO MD PhD MSc BSc DMSO EDTA PBS DPPH ABTS MTT ELISA HPLC TLC FTIR XRD SEM-EDX TEM IC50 EC50 LD50 ED50 MIC MBC ' +
  'ALT AST ALP LDH HDL LDL VLDL TG TC SOD CAT GSH GPx MDA ROS TNF IL NF TGF VEGF COX iNOS NO MAPK ERK JNK AKT PI3K mTOR ' +
  'SARS GraphPad IBM SAS USD PKR INR CRP ESR HbA1c FBS RBC WBC Hb Hct MCV MCH MCHC PLT DPX H&E GC-MS LC-MS UV-Vis HPLC-MS UPLC ' +
  'FITC DAPI CID CLSI ATCC CONSORT STROBE PRISMA ARRIVE CARE TREND STARD NIST NCBI BLAST USA SPF IACUC IRB GmbH LLC NY CA MA MO MD NJ PA TX').split(/\s+/));
// English words, company and software names written in capitals: not abbreviations to spell out
const CAPS_WORDS = new Set(('AND OR THE OF IN ON FOR WITH NOT TO BY AT AS IS ARE WAS BE FROM ALL NO YES NA NS ND MERCK SIGMA ALDRICH FLUKA ' +
  'BDH OXOID DIFCO HIMEDIA MEGA MOE PYMOL ORIGIN PRISM EXCEL STATA MINITAB MATLAB JMP FEI ZEISS NIKON OLYMPUS LEICA BRUKER AGILENT SHIMADZU ' +
  'WATERS THERMO').split(/\s+/));
const escRe = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** A capitalised token that is an abbreviation to spell out: not a gene, strain, compound or accession code with digits
 * ("TRIM29", "PA01", "MG132", "GSE87473"), a hyphenated name ("Xian-Hua", "Stat-Ease", "Chi-Square"), a chemical group
 * ("CO", "NH", "CH"), a word in capitals, nor a software or company name */
function abbrCandidate(ab, text, at) {
  if (ab.length < 2 || ab.length > 10 || COMMON_ABBR.has(ab) || CAPS_WORDS.has(ab) || isFormula(ab) || /^[A-Z][a-z]+[A-Z]?[a-z]+$/.test(ab)) return false;
  // ... a gene or protein name (MexB, MexAB-OprM) or a letter code glued to a word in a table (CEthanol)
  // ... a unit (MPa, kDa), a bond (O-H, N-H), a dye after its protein letter ("Annexin V-FITC")
  if (/^(?:MPa|kPa|GPa|kDa|MHz|GHz|kHz|mAU|kV|mV|mA|kcal|kJ)$/.test(ab) || /^[A-Z][a-z]?-[A-Z][a-z]?$/.test(ab) || (/^[A-Z]-/.test(ab) && COMMON_ABBR.has(ab.slice(2)))) return false;
  if (/^(?:[IVXLC]+|[A-Z]\d*)$/.test(ab) || /\d/.test(ab) || /^[A-Z][a-z]{2,}[A-Z]/.test(ab) || /^[A-Z]{2}[a-z]{3,}$/.test(ab) || /^[A-Z][a-z]+-[A-Z]/.test(ab) || /^[A-Z]-[A-Z][a-z]/.test(ab) || /^[CHNOS]{2,3}$/.test(ab)) return false;
  if (at != null) {
    const before = text.slice(Math.max(0, at - 3), at), after = text.slice(at + ab.length, at + ab.length + 25);
    if (/\d-$/.test(before) || /\w\.$/.test(before) || /^[.](?:LIB|lib|exe|txt)\b/.test(after) || /^\s*(?:software|program(?:me)?|package|suite|version|v\s?\d|\d+(?:\.\d+)*\s*(?:software|\())/i.test(after)) return false;
    // a word in capitals among others (a heading, "SKIN AND SUBCUTANEOUS TISSUE DISORDERS")
    if (/^[A-Z]+$/.test(ab) && /\b[A-Z]{2,}\s+[A-Z]{2,}\b/.test(text.slice(Math.max(0, at - 25), at + ab.length + 25)) && ab.length >= 3) return false;
    // factor codes of a design ("AB, AC, AD, BC"): three or more two-letter codes of A-H in the sentence
    if (/^[A-H]{2}$/.test(ab) && (text.slice(Math.max(0, at - 120), at + 120).match(/\b[A-H]{2}\b/g) || []).length >= 3) return false;
  }
  return true;
}
/** Where each abbreviation is spelled out: "full name (ABC)", "(ABC; ...)", "(ABC, ...)", "ABC (full name)", and the
 * glossaries of the abbreviation lists and table notes ("ABC: full name", "ABC, full name;", "ABC = full name") */
function definitionsIn(text) {
  const defined = new Map();
  const add = (ab, at) => { ab = ab.replace(/(?<=[A-Z0-9])s$/, ''); if (!defined.has(ab) || defined.get(ab) > at) defined.set(ab, at); };
  for (const m of text.matchAll(/([\p{L}\p{N}][\p{L}\p{N}'’-]*(?:\s+[\p{L}\p{N}][\p{L}\p{N}'’-]*){0,8})\s*\(\s*([A-Z][A-Za-z0-9-]*[A-Z0-9][A-Za-z0-9-]*s?)\s*[),;]/gu)) add(m[2], m.index);
  for (const m of text.matchAll(/\b([A-Z][A-Za-z0-9-]{1,9})\s*\(\s*([A-Za-z][a-z-]+(?:\s+[A-Za-z][A-Za-z-]+){1,8})\s*\)/g)) add(m[1], m.index);
  for (const m of text.matchAll(/(?:^|[\n;.]\s*|\bAbbreviations?\s*:\s*)([A-Z][A-Za-z0-9-]{1,9})\s*(?:[:=]|,(?=\s*[a-z]))\s*[A-Za-z][a-z]/g)) add(m[1], m.index);
  return defined;
}

/** text: the part checked (from the abstract on); defsText: the whole manuscript's text, where the definitions are looked
 * for (an affiliation's "(SZABIST)" counts) */
function abbreviationCheck(text, defsText = text) {
  const offset = Math.max(0, defsText.indexOf(text.slice(0, 60)));
  const defined = definitionsIn(defsText);
  const firstUse = new Map(), uses = new Map();
  for (const m of text.matchAll(/\b([A-Z][A-Za-z0-9-]*[A-Z][A-Za-z0-9-]*)\b/g)) {
    const ab = abbrToken(m[1]);
    if (!abbrCandidate(ab, text, m.index)) continue;
    uses.set(ab, (uses.get(ab) || 0) + 1);
    if (!firstUse.has(ab)) firstUse.set(ab, m.index + offset);
  }
  const never = [], late = [];
  for (const [ab, n] of uses) {
    if (n < 2) continue;
    if (!defined.has(ab)) never.push(`${ab} (used ${n}×)`);
    else if (firstUse.get(ab) < defined.get(ab) - 2) late.push(`${ab} (used before it is spelled out: “${clip(defsText.slice(Math.max(0, firstUse.get(ab) - 40), firstUse.get(ab) + 40), 90)}”)`);
  }
  return { never, late, defined };
}
/**
 * The study's own subject: abbreviations in the title or the keywords ("SLP-2", "CCBE1") and those whose words the title
 * spells out ("PTC" for "papillary thyroid carcinoma"). They run through every table and figure of the paper, and a
 * legend is not asked to define them again (G.P-15809, 4 Dec 2026: every footnote and caption failed for SLP-2, CCBE1, PTC)
 */
function subjectAbbreviations(title, keywords = '') {
  const out = new Set();
  for (const m of `${title} ${keywords}`.matchAll(/\b([A-Z][A-Za-z0-9-]*[A-Z0-9][A-Za-z0-9-]*)\b/g)) out.add(abbrToken(m[1]));
  // initials of every run of 2 to 6 title words ("of", "and", "the" skipped, as abbreviations do)
  const w = String(title).split(/[\s/,:;()-]+/).filter(x => x && !/^(?:of|and|the|in|on|for|with|by|to|a|an)$/i.test(x));
  for (let i = 0; i < w.length; i++) for (let n = 2; n <= 6 && i + n <= w.length; n++) out.add(w.slice(i, i + n).map(x => x[0].toUpperCase()).join(''));
  return out;
}
/** The abbreviations of a caption or table that it does not define itself (genes and codes with digits only when the
 * manuscript spells them out somewhere, i.e. they are abbreviations) */
function undefinedIn(t, own, defined) {
  const out = [];
  for (const m of t.matchAll(/\b([A-Z][A-Za-z0-9-]*[A-Z][A-Za-z0-9-]*)\b/g)) {
    const a = abbrToken(m[1]);
    if (out.includes(a) || /^(?:Fig|Table)$/i.test(a) || a.length < 2 || a.length > 10 || COMMON_ABBR.has(a) || CAPS_WORDS.has(a) || isFormula(a)) continue;
    if (!abbrCandidate(a, t, m.index) && !(defined.has(a) && !/^[A-Z][a-z]+-[A-Z]/.test(a) && !/^[A-Z][a-z]+[A-Z]?[a-z]+$/.test(a))) continue;
    const e = escRe(a);
    if (new RegExp(`\\b${e}s?\\s*(?:[:=,]|\\(\\s*[a-z])|\\(\\s*${e}s?\\s*[),;]|${e}s?\\s*[-–]\\s*[a-z]`).test(own)) continue;
    out.push(a);
  }
  return out;
}

// ------------------------------------------------------------------ the Introduction and Discussion's statements

// a knowledge gap: "remains unclear", "has not been thoroughly evaluated", "remain conspicuously scarce", "a notable dearth of"
const GAP_RE = new RegExp(String.raw`[^.]*\b(?:(?:remains?|remained) (?:\w+ly )?(?:unclear|unknown|limited|elusive|poorly understood|scarce|unexplored|uncertain|controversial|unresolved|to be (?:determined|elucidated|clarified|explored|established|investigated))` +
  String.raw`|little (?:is|has been) (?:known|reported|studied)|(?:limited|scarce|insufficient|sparse|lack of|no|few) (?:data|information|studies|research|evidence|reports?|investigations?)` +
  String.raw`|(?:not|never) (?:been |yet (?:been )?)?(?:\w+ly )?(?:explored|investigated|studied|elucidated|reported|evaluated|assessed|examined|characteri[sz]ed|established|understood|addressed|determined|documented|defined|clear)` +
  String.raw`|has (?:yet|still) to be|have (?:yet|still) to be|yet to be|dearth|paucity|understudied|under-?explored|scarcity|knowledge gap|research gap|\bgap\b[^.]{0,30}\b(?:knowledge|literature|research)|unanswered|unknown whether|it is unclear|does not (?:directly )?(?:prove|establish|explain|address)|is (?:still )?(?:poorly|incompletely|not well) understood[^.]*`
  + String.raw`)\b[^.]*\.`, 'i');
// the aim: "aimed to", "The objective of this study", "This study therefore combined ... to evaluate whether", "Here, we ..."
const AIM_RE = new RegExp(String.raw`[^.]*\b(?:aim(?:ed|s)?\b|objectives? (?:of|was|were|is|are)|the purpose of (?:this|the present|our)|this (?:study|work|research|investigation|paper|article)[^.]{0,320}\b(?:to (?:evaluate|investigate|assess|determine|explore|examine|compare|characteri[sz]e|identify|develop|establish|test|analy[sz]e|elucidate|study))` +
  String.raw`|(?:we|this study|the present study|the current study) (?:therefore |thus |hence )?(?:\w+ly )?(?:aimed|sought|set out|investigated|evaluated|examined|assessed|explored|compared|hypothesi[sz]ed|determined|analy[sz]ed|developed|characteri[sz]ed)|the (?:present|current) (?:study|work|investigation|research) (?:was|is|has|therefore|thus|aims?|aimed|evaluated|investigated|examined|assessed|explored|sought|adopted|designed)|here,? we\b|in this (?:study|work),? we\b|hypothesi[sz]ed that)[^.]*\.`, 'i');
const LIM_RE = /[^.\n]*\b(?:limitations?|limited by|shortcomings?|drawbacks?|a weakness|caveats?|small sample size|sample size was (?:small|limited)|should be interpreted with caution|cannot (?:be )?(?:fully )?(?:rule[sd]? out|exclude[sd]?|discriminate|determine[sd]?|establish(?:ed)?|generali[sz]ed?)|was not (?:assessed|measured|evaluated|possible)|were not (?:assessed|measured|evaluated|available)|lacks? (?:of )?(?:a |an )?(?:control|clinical|validation|long-term|in vivo|follow-up|data|replication|randomi[sz]ation|blinding))\b[^.\n]*(?:\.|$)/im;
const FUT_RE = /[^.\n]*\b(?:future (?:studies|research|work|investigations?|trials?|directions?|perspectives?|experiments?)|in the future|for further (?:studies|research|work)|further\s+(?:[\w-]+\s+){1,4}(?:studies|research|trials?|investigations?|experiments?|validation)\s+(?:are|is|were|will be|should|would|could|may)|(?:studies|research|trials?|investigations?|validation)\s+(?:are|is) (?:still )?(?:warranted|needed|required)|further (?:studies|research|investigations?|work|trials?|experiments?|validation|evaluation)|warrants? (?:further|future)|(?:should|could|will|need to|needs to|must) be (?:explored|investigated|studied|examined|evaluated|validated|confirmed|tested|conducted|addressed)|remains? to be (?:determined|explored|investigated|elucidated))\b[^.\n]*(?:\.|$)/im;

/** A sentence the AI quoted, when it really stands in the text (its letters, ignoring spacing and punctuation), else '' */
function quoted(q, text, min = 25) {
  const k = s => String(s || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
  const qk = k(String(q || '').replace(/…$|\.\.\.$/, ''));
  return qk.length >= min && k(text).includes(qk.slice(0, Math.min(qk.length, 80))) ? clip(q, 400) : '';
}

// ------------------------------------------------------------------ the AI reading (three judgement questions)

async function aiJudge({ title, abstract, intro, discussion }) {
  const W = require('../workersAi');
  // Llama 4 Scout by default: the same answers as Qwen 3.8 on the test manuscripts in less than half the time (30 Nov 2026)
  const model = W.modelName(process.env.GALLEY_AI_MODEL) || '@cf/meta/llama-4-scout-17b-16e-instruct';
  if (!model || !W.enabled()) return null;
  const schema = {
    type: 'object',
    properties: {
      titleMatchesAbstract: { type: 'boolean' }, titleReason: { type: 'string' },
      gapStated: { type: 'boolean' }, objectiveStated: { type: 'boolean' }, introReason: { type: 'string' },
      limitationsStated: { type: 'boolean' }, futureDirectionsStated: { type: 'boolean' }, limitationsAtEnd: { type: 'boolean' }, discussionReason: { type: 'string' },
      gapSentence: { type: 'string' }, aimSentence: { type: 'string' }, limitationSentence: { type: 'string' }, futureSentence: { type: 'string' },
      problemFirst: { type: 'boolean' }, problemSentence: { type: 'string' }, backgroundReason: { type: 'string' },
      designStated: { type: 'boolean' }, design: { type: 'string' }, designSentence: { type: 'string' }
    },
    required: ['titleMatchesAbstract', 'titleReason', 'gapStated', 'objectiveStated', 'introReason', 'limitationsStated', 'futureDirectionsStated', 'limitationsAtEnd', 'discussionReason', 'gapSentence', 'aimSentence', 'limitationSentence', 'futureSentence',
      'problemFirst', 'problemSentence', 'backgroundReason', 'designStated', 'design', 'designSentence'],
    additionalProperties: false
  };
  const system = `You check an accepted manuscript of a pharmaceutical sciences journal before typesetting. Answer from the text only.
titleMatchesAbstract: the title and the abstract are about the same subject, intervention, population, design and main finding/aim. Judge the concepts, not the wording: synonyms and other forms of a word are the same concept and normal academic style (title "efficacy" = abstract "effective" or "therapeutic effects"; "individually" = "alone"; "pain" = "analgesic"; "management" = "treatment"; "investigation" = "study aimed to evaluate"). False only when the title names a subject, drug, species, population, design or outcome that the abstract does not cover or contradicts (e.g. title "rats", abstract "mice"); titleReason then names that concept.
gapStated: the Introduction says what is not yet known (a knowledge gap). objectiveStated: it states the study's aim or objectives.
limitationsStated / futureDirectionsStated: the Discussion (or the text after it) states the study's limitations / future research directions;
limitationsAtEnd: they come at the end of the Discussion. Each reason is one short sentence quoting or naming what decided it.
gapSentence / aimSentence / limitationSentence / futureSentence: the sentence of the text that states the knowledge gap / the aim / a limitation / a future direction, copied word for word; "" when the text has none.
problemFirst: the abstract's Background (its opening part) first states the clinical or scientific problem (why it matters: a disease, a burden, a need) before any knowledge gap or aim; false when it jumps straight to the aim or never states the problem. problemSentence: that problem sentence copied word for word ("" when none). backgroundReason: one short sentence.
designStated: the abstract names the specific experimental design (e.g. randomized controlled trial, cross-sectional, cohort, case-control, retrospective, in vivo animal study with its model, in vitro cell study, in silico / docking, formulation development with a named design such as Box-Behnken, systematic review); naming only the methods (assays) is not a design. design: the design named ("" when none). designSentence: the abstract sentence naming it, copied word for word.
Answer with JSON only, following this schema: ${JSON.stringify(schema)}`;
  const user = `Title: ${title}\n\nAbstract: ${clip(abstract, 3000)}\n\nIntroduction: ${clip(intro, 6000)}\n\nEnd of the Discussion: ${String(discussion || '').slice(-4000)}`;
  try {
    const r = await W.chat({ model, system, user, schema, maxTokens: 2000, timeout: Number(process.env.GALLEY_AI_TIMEOUT_MS) || 45000 });
    return r.json && typeof r.json.titleMatchesAbstract === 'boolean' ? { ...r.json, model } : null;
  } catch (e) { console.warn(`[galley] AI reading unavailable: ${e.message.slice(0, 160)}`); return null; }
}

/**
 * One Workers AI reading with a JSON schema: -> the answer with its model, or null (not set up, no answer, an error).
 * deep: the comparisons of two sections, read by a reasoning model (GALLEY_DEEP_MODEL, else Qwen 3.8: on published PJPS
 * articles with planted contradictions Llama 4 Scout passed "the treatment cures the disease completely in every
 * patient" as supported by the Results, 12 Dec 2026)
 */
async function aiAsk(what, system, user, schema, { maxTokens = 2500, test = j => j, deep = false, timeout = null } = {}) {
  const W = require('../workersAi');
  const model = (deep && W.modelName(process.env.GALLEY_DEEP_MODEL)) || (deep ? '@cf/qwen/qwen3.8-27b' : W.modelName(process.env.GALLEY_AI_MODEL) || '@cf/meta/llama-4-scout-17b-16e-instruct');
  if (!W.enabled() || /^(?:off|0|false|no)$/i.test(process.env.GALLEY_AI || '')) return null;
  // at most a few reasoning calls at once (ten together queued at Cloudflare and ran out of time, 12 Dec 2026)
  if (deep) await deepSlot();
  try { return await askOnce(what, model, system, user, schema, { maxTokens, test, deep, timeout }); } finally { if (deep) deepFree(); }
}
let deepBusy = 0;
const deepQueue = [];
const deepSlot = () => (deepBusy < (Number(process.env.GALLEY_AI_PARALLEL) || 4) ? (deepBusy++, Promise.resolve()) : new Promise(r => deepQueue.push(r)));
const deepFree = () => { const next = deepQueue.shift(); if (next) next(); else deepBusy--; };
async function askOnce(what, model, system, user, schema, { maxTokens, test, deep, timeout }) {
  const W = require('../workersAi');
  const t0 = Date.now();
  for (let t = 1; t <= (deep ? 1 : 2); t++) {
    try {
      const r = await W.chat({ model, system: `${system}\nAnswer with JSON only, following this schema: ${JSON.stringify(schema)}`, user, schema, maxTokens, timeout: timeout || Number(process.env.GALLEY_AI_TIMEOUT_MS) || (deep ? 90000 : 60000) });
      if (process.env.GALLEY_AI_DEBUG) console.log(`[galley] AI ${what}: ${Math.round((Date.now() - t0) / 1000)} s, ${user.length} characters, ${r.json && test(r.json) ? 'answered' : 'no answer'}`);
      if (r.json && test(r.json)) return { ...r.json, model };
    } catch (e) {
      console.warn(`[galley] AI ${what} unavailable after ${Math.round((Date.now() - t0) / 1000)} s (${user.length} characters): ${e.message.slice(0, 160)}`);
      // (a refused model or a reading that ran out of time is not asked twice: the request has a time limit)
      if (/left out for today|HTTP 40[13]|abort|timeout/i.test(e.message)) return null;
    }
  }
  return null;
}
const RULES = `Report only real problems an editor would correct: a different number, unit, group name, dose, time point, design or direction of effect, a claim the other section gives no basis for, or a finding missing from one side. Wording differences, summaries and details given in only one place are not problems.
Every issue quotes the manuscript word for word: aQuote is a short exact passage (6 to 30 words) copied from the FIRST text, bQuote one copied from the SECOND text ("" when the second text has nothing on it); problem says what is wrong in one sentence. An issue you cannot quote is not reported. issues is [] when there is none, and same is then true.
severity: "major" when a reader would be misled - a contradicted number, direction, significance, group, dose, design or sample, a method or result with no counterpart, or a claim the other text gives no basis for; "minor" for emphasis, interpretation, a recommendation or outlook, or a detail stated in one place only. same is false only when there is a major issue.`;

/**
 * Two parts of the manuscript compared by the reasoning model: the first read sentence by sentence against the second.
 * -> { same, issues: [{ aQuote, bQuote, problem }], model } or null
 */
async function aiCompare(what, task, [aName, aText, aMax], [bName, bText, bMax]) {
  if (!String(aText || '').trim() || !String(bText || '').trim()) return null;
  // a long FIRST text in parts of about 7,000 characters, each compared with the SECOND text in its own call, side by
  // side (one call over a 20,000-character Results and an 18,000-character Methods ran out of time on 4 of 4
  // published articles, 12 Dec 2026)
  const A = clip(aText, aMax || 16000);
  const parts = [];
  if (A.length <= 7000) parts.push(A);
  else {
    let cur = '';
    for (const para of A.split(/\n+/)) {
      if (cur && cur.length + para.length > 6000) { parts.push(cur); cur = ''; }
      cur += (cur ? '\n' : '') + para;
    }
    if (cur) parts.push(cur);
  }
  const answers = (await Promise.all(parts.map((p, i) => compareOnce(`${what}${parts.length > 1 ? ` (part ${i + 1})` : ''}`, task, [aName, p], [bName, clip(bText, bMax || 18000)])))).filter(Boolean);
  if (!answers.length) return null;
  let issues = answers.flatMap(a => a.issues);
  // "never described / not established" when the SECOND text does say it: dropped (most false alarms on published
  // articles were claims the other section makes in other places, 12 Dec 2026)
  issues = issues.filter(x => !saidIn(x, bText));
  // the remaining major issues read again, each against the SECOND text: only the confirmed ones stay major
  const major = issues.filter(x => x.severity !== 'minor');
  if (major.length) {
    const v = await verifyIssues(what, [aName, A], [bName, clip(bText, bMax || 18000)], major);
    if (v) major.forEach((x, i) => { if (v[i] === false) x.severity = 'minor'; });
  }
  return { same: !issues.some(x => x.severity !== 'minor') && answers.every(a => a.same || a.issues.length), issues, model: answers[0].model };
}

const CONTENT_WORDS = s => uniq((String(s || '').toLowerCase().match(/[a-zα-ω][a-zα-ω0-9-]{3,}/g) || []).filter(w => !/^(?:that|this|with|from|were|was|have|has|been|than|which|also|these|those|their|there|into|more|less|such|both|each|other|only|after|before|between|study|studies|results?|patients?|group|groups|significantly|significant|showed|shown|observed)$/.test(w)));
/** An issue that says the SECOND text lacks something (no quote from it, or "never / not mentioned") when a passage of
 * the SECOND text holds most of its words */
function saidIn(x, bText) {
  if (String(x.bQuote || '').trim() && !/\b(?:never|not (?:mention|describ|report|establish|discuss|address|present)|no (?:mention|basis|counterpart|descri)|absent|lacks?|missing)\w*/i.test(x.problem)) return false;
  const want = CONTENT_WORDS(x.aQuote);
  if (want.length < 4) return false;
  const sents = String(bText || '').split(/(?<=[.!?])\s+/);
  for (let i = 0; i < sents.length; i++) {
    const have = new Set(CONTENT_WORDS(`${sents[i]} ${sents[i + 1] || ''}`));
    if (want.filter(w => have.has(w) || have.has(w.replace(/s$/, ''))).length >= want.length * 0.75) return true;
  }
  return false;
}

/** A second reading of the major issues: each one confirmed (true) or not (false) against the two texts -> [bool] or null */
async function verifyIssues(what, [aName, aText], [bName, bText], issues) {
  const schema = { type: 'object', additionalProperties: false, required: ['verdicts'], properties: { verdicts: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['n', 'real'], properties: { n: { type: 'integer' }, real: { type: 'boolean' } } } } } };
  const system = `You double-check findings another reviewer made when comparing a manuscript's ${aName} with its ${bName}. For each numbered finding decide real: true only when the ${bName} really contradicts the quoted passage, or really gives no basis at all for it anywhere (read the whole ${bName}); false when the ${bName} supports it in other words, the difference is only emphasis or wording, or the finding misreads the text. Answer from the texts only.`;
  const user = `FINDINGS:\n${issues.map((x, i) => `${i + 1}. ${aName}: “${clip(x.aQuote, 300)}”${x.bQuote ? ` / ${bName}: “${clip(x.bQuote, 300)}”` : ''} – ${clip(x.problem, 300)}`).join('\n')}\n\n${aName.toUpperCase()}:\n${clip(aText, 8000)}\n\n${bName.toUpperCase()}:\n${bText}`;
  const r = await aiAsk(`${what} check`, system, user, schema, { deep: true, maxTokens: 1500, timeout: 50000, test: j => Array.isArray(j.verdicts) });
  return r ? issues.map((x, i) => r.verdicts.find(v => v.n === i + 1)?.real ?? null) : null;
}

/** One comparison call -> { same, issues, model } or null */
function compareOnce(what, task, [aName, aText], [bName, bText]) {
  const schema ={ type: 'object', additionalProperties: false, required: ['same', 'issues'], properties: {
    same: { type: 'boolean' },
    issues: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['aQuote', 'bQuote', 'problem', 'severity'], properties: { aQuote: { type: 'string' }, bQuote: { type: 'string' }, problem: { type: 'string' }, severity: { type: 'string', enum: ['major', 'minor'] } } } } } };
  const system = `You check an accepted manuscript of a pharmaceutical sciences journal before typesetting. You compare its ${aName} (the FIRST text) with its ${bName} (the SECOND text). Answer from the two texts only.
${task}
Go through the FIRST text sentence by sentence and check each statement against the SECOND text.
${RULES}`;
  const user = `FIRST TEXT – ${aName.toUpperCase()}:\n${aText}\n\nSECOND TEXT – ${bName.toUpperCase()}:\n${bText}`;
  return aiAsk(what, system, user, schema, { deep: true, maxTokens: 6000, test: j => typeof j.same === 'boolean' && Array.isArray(j.issues) });
}

/** The Abstract against the Methods and the Results (three comparisons side by side) -> { groups, text, methods } (each null when not read) */
async function aiAbstract({ abstract, methods, results, legends = '' }) {
  // each comparison reads its own part of a structured abstract: its Results (and Conclusion) against the Results, its
  // Methods against the Methods (the whole abstract made every comparison report a method sentence, 12 Dec 2026)
  const partOf = re => (abstract.match(re) || [])[1] || '';
  const absResults = partOf(/\b(?:results?|findings)\s*[:.]\s*([\s\S]*?)$/i) || abstract;
  const absMethods = partOf(/\b(?:methods?|materials and methods|design)\s*[:.]\s*([\s\S]*?)(?=\b(?:results?|findings)\s*[:.]|$)/i) || abstract;
  const [groups, text, meth] = await Promise.all([
    aiCompare('group names', `same: every study group (arm, treatment group, cohort, dose group, control group) named in the abstract has its exact counterpart in the Materials and Methods, Results, tables and figure legends - the same wording, spelling, abbreviation, capitalisation, dose or intervention description and arm order (e.g. not "Group A/B" in the abstract but "Control/High-dose" in the other, not "200 mg/kg" in one and "250 mg/kg" in the other, not "STZ" in one and "Stz" in the other). Report ONLY group names that are mismatched, renamed, swapped or abbreviated inconsistently - nothing about methods, results or numbers; same is true and issues [] when the abstract names no groups.`,
      ['Abstract', abstract, 3500], ['Materials and Methods, Results, tables and figure legends', `${methods}\n\n${results}${legends ? `\n\n${legends}` : ''}`, 26000]),
    aiCompare('abstract vs results', `same: ${PARAMS['abs-text'][1]} A finding of the abstract described with the opposite direction (higher / lower, increased / decreased), a significance the Results do not report, or a result the Results do not contain is a problem.`,
      ['Abstract’s Results', absResults, 3500], ['Results', results, 20000]),
    aiCompare('abstract vs methods', `same: ${PARAMS['methods-abstract'][1]} A method, assay, design, sample, dose or duration the abstract names that the Methods never describe (or describe differently) is a problem.`,
      ['Abstract’s Methods', absMethods, 3500], ['Materials and Methods', methods, 20000])
  ]);
  // a group issue names a group (the model reports other differences under any heading)
  if (groups) groups.issues = groups.issues.filter(x => /\b(?:groups?|arms?|cohorts?|controls?|placebo|vehicle|dose|treated|treatment|untreated|sham|normal)\b/i.test(`${x.aQuote} ${x.bQuote}`));
  return groups || text || meth ? { groups, text, methods: meth, model: (groups || text || meth).model } : null;
}

/** The sections against each other: Results vs Methods, Discussion vs Results, Conclusion vs Discussion, and the objectives
 * answered -> { results, discussion, conclusion, objectives } (each null when not read) */
async function aiSections({ intro, methods, results, discussion, conclusion, abstract }) {
  const objSchema = { type: 'object', additionalProperties: false, required: ['objectives', 'unanswered', 'allAnswered', 'reason'], properties: {
    objectives: { type: 'array', items: { type: 'string' } }, unanswered: { type: 'array', items: { type: 'string' } }, allAnswered: { type: 'boolean' }, reason: { type: 'string' } } };
  // the conclusion: the section, else the abstract's conclusion with the end of the Discussion
  const absConcl = (String(abstract || '').match(/\b(?:conclusions?|interpretation)\s*[:.]\s*([\s\S]+)$/i) || [])[1] || '';
  const concl = conclusion || `${absConcl}\n${String(discussion || '').slice(-1500)}`.trim();
  const [res, disc, con, obj] = await Promise.all([
    aiCompare('results vs methods', `same: ${PARAMS['results-methods'][1]} A result whose measurement, assay or analysis the Methods never describe is an orphan result (bQuote ""). Results the Methods describe in other words are fine.`,
      ['Results', results, 20000], ['Materials and Methods', methods, 12000]),
    aiCompare('discussion vs results', `same: ${PARAMS['discussion-results'][1]} Comparisons with the literature and mechanisms offered as possibilities ("may", "could", "suggests") are fine; a statement presented as proven by this study that its Results do not show, or a claim of cure, safety or superiority beyond what was tested, is a problem (bQuote "").`,
      ['Discussion', discussion, 20000], ['Results', results, 20000]),
    conclusion ? aiCompare('conclusion vs discussion', `same: ${PARAMS['concl-discussion'][1]} A claim, mechanism, recommendation or disease the Discussion never established is a problem (bQuote "").`,
      ['Conclusion', conclusion, 3000], ['Discussion', discussion, 24000]) : Promise.resolve(null),
    aiAsk('objectives', `You check an accepted manuscript of a pharmaceutical sciences journal before typesetting. objectives: each aim or objective the Introduction (or the Abstract) states, short. unanswered: those the Conclusion does not answer ([] when it answers all). allAnswered: true when unanswered is []. reason: one short sentence. Answer from the texts only.`,
      `ABSTRACT:\n${clip(abstract, 2500)}\n\nEND OF THE INTRODUCTION:\n${String(intro || '').slice(-2500)}\n\nCONCLUSION:\n${clip(concl, 2500)}`, objSchema, { deep: true, maxTokens: 1500, test: j => Array.isArray(j.unanswered) })
  ]);
  return res || disc || con || obj ? { results: res, discussion: disc, conclusion: con, objectives: obj } : null;
}

/** The scientific names written in the manuscript (Workers AI): genus-species names and gene symbols -> { names, genes } or null */
function aiNames({ title, abstract, methods, results }) {
  const schema = { type: 'object', additionalProperties: false, required: ['names', 'genes'], properties: { names: { type: 'array', items: { type: 'string' } }, genes: { type: 'array', items: { type: 'string' } } } };
  const system = `List the scientific names of organisms in this manuscript text, exactly as written: binomial names (genus and species, e.g. "Curcuma longa", "Escherichia coli"), their abbreviated forms ("C. longa", "E. coli") and genus names used alone ("Staphylococcus"). Not drug names, chemical names, plant families (-aceae), common names or brand names. genes: gene symbols written as genes (e.g. "TP53", "Nrf2" mRNA, "bcl-2" gene), not proteins. [] when none.`;
  return aiAsk('species names', system, `${title}\n\n${clip(abstract, 2500)}\n\n${clip(methods, 6000)}\n\n${clip(results, 3000)}`, schema, { maxTokens: 800, test: j => Array.isArray(j.names) });
}

/**
 * The trends of the Word charts against what the Results text says about them (Workers AI): charts: [{ n, caption,
 * data, sentences }] -> { figures: [{ n, agrees, problem, quote }], model } or null
 */
function aiChartTrends(charts) {
  if (!charts.length) return Promise.resolve(null);
  const schema = { type: 'object', additionalProperties: false, required: ['figures'], properties: { figures: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['n', 'agrees', 'problem', 'quote'], properties: {
    n: { type: 'integer' }, agrees: { type: 'string', enum: ['yes', 'no', 'unclear'] }, problem: { type: 'string' }, quote: { type: 'string' } } } } } };
  const system = `For each figure of a manuscript you get its data (the values the chart is drawn from) and the Results sentences citing it. agrees: "no" when a sentence claims an increase, decrease, peak, plateau, ranking or difference that the data do not show (or the opposite); "yes" when the sentences agree with the data; "unclear" when they make no claim the data could check. problem: one sentence ("" when agrees is yes). quote: the sentence that disagrees, copied word for word ("" when none).`;
  const user = charts.map(c => `Fig. ${c.n}: ${clip(c.caption, 300)}\nData: ${clip(c.data, 1500)}\nResults sentences: ${c.sentences.map(s => `“${clip(s, 300)}”`).join(' ')}`).join('\n\n');
  return aiAsk('chart trends', system, user, schema, { maxTokens: 1500, test: j => Array.isArray(j.figures) });
}

// ------------------------------------------------------------------ novelty: the conclusion against the closest papers

// the authors' own statement of what is new ("for the first time", "to our knowledge, no study has ...", "novel")
const NOVELTY_CLAIM = /[^.\n]*\b(?:for the first time|(?:is|was|being) the first\b|first (?:study|report|investigation|attempt|evidence|demonstration)|to (?:the best of )?(?:our|the authors['’]?) knowledge|novel(?:ty)?\b|unlike (?:previous|earlier|prior|other)|in contrast to (?:previous|earlier|prior)|(?:adds?|extends?|expands?|contributes?) (?:to )?(?:the )?(?:current |existing |limited )?(?:knowledge|literature|evidence|understanding)|new (?:evidence|insights?|findings?|approach|perspective)|(?:has|have) not (?:been )?(?:previously )?(?:reported|investigated|studied|explored))\b[^.\n]*\./gi;
/** The conclusion of an abstract (after "Conclusion:"), else its last two sentences */
function conclusionOf(text) {
  const t = String(text || '').replace(/\s+/g, ' ').trim();
  const m = t.match(/\b(?:conclusions?|interpretation|significance)\s*[:.]\s*(.{40,})$/i);
  return m ? m[1] : t.split(/(?<=[.!?])\s+(?=[A-Z])/).slice(-2).join(' ');
}
/** Two or three literature searches for the manuscript, written by the Workers AI model (the study's intervention,
 * population or model and outcome), else the title's specific words and the keywords */
async function searchQueries({ title, abstract, keywords }) {
  const N = require('../checks/novelty');
  const own = [N.tokens(title).slice(0, 8).join(' '), ...(keywords?.length >= 2 ? [keywords.slice(0, 4).join(' ')] : [])].filter(x => x.trim());
  const W = require('../workersAi');
  if (!W.enabled()) return own;
  const model = W.modelName(process.env.GALLEY_AI_MODEL) || '@cf/meta/llama-4-scout-17b-16e-instruct';
  const schema = { type: 'object', properties: { queries: { type: 'array', items: { type: 'string' } } }, required: ['queries'], additionalProperties: false };
  try {
    const r = await W.chat({ model, schema, maxTokens: 300, timeout: 30000,
      system: `Write three short literature search queries (4 to 8 words each, no quotes, no operators) that would find published papers reaching the same conclusion as this manuscript: its intervention or exposure, its population or model, and its main outcome. Answer with JSON only, following this schema: ${JSON.stringify(schema)}`,
      user: `Title: ${title}\n\nAbstract: ${clip(abstract, 2500)}` });
    const q = (r.json?.queries || []).map(x => String(x).replace(/["“”]/g, '').trim()).filter(x => x.length > 8 && x.length < 120).slice(0, 3);
    return q.length ? uniq([...q, own[0]]) : own;
  } catch (e) { return own; }
}
/**
 * The five published papers closest to the manuscript, with their abstracts, or { error }: Google search (the web search
 * the Similarity Report uses: Google Programmable Search or Brave, never the SerpApi searches kept for Google Scholar)
 * and Europe PMC (the PubMed literature, free) find them; Workers AI embeddings (else the word overlap) rank them.
 */
async function closestPapers(meta) {
  if (/^(?:off|0|false|no)$/i.test(process.env.GALLEY_NOVELTY || '')) return { error: 'off' };
  const timeout = Number(process.env.GALLEY_NOVELTY_TIMEOUT_MS) || 90000;
  let timer;
  const late = new Promise(r => { timer = setTimeout(() => r({ error: 'The search for the closest published papers took too long' }), timeout); });
  try { return await Promise.race([findClosest(meta), late]); } catch (e) { return { error: e.message }; } finally { clearTimeout(timer); }
}
async function findClosest(meta) {
  const N = require('../checks/novelty');
  const { titleSimilarity } = require('../text');
  const title = String(meta.title || '').trim(), abstract = String(meta.abstract || '').trim();
  if (title.length < 15) return { error: 'The manuscript title was not found' };
  const queries = await searchQueries({ title, abstract, keywords: meta.keywords });
  const WS = require('../webSearch');
  const web = WS.enabled() && WS.provider() !== 'SerpApi (Google)';
  const [epmc, google] = await Promise.all([
    Promise.all([title.replace(/[^\p{L}\p{N}\s-]/gu, ' '), ...queries].map(q => N.epmcSearch(q, 15, true))),
    web ? Promise.all(queries.map(q => WS.phraseSearch(q, 10, '', { quoted: false }).catch(() => ({ ok: false })))) : Promise.resolve([])
  ]);
  const seen = new Set();
  const key = t => decodeXml(String(t || '')).toLowerCase().replace(/<[^>]+>/g, '').replace(/[^a-z0-9]/g, '').slice(0, 120);
  const cands = [];
  const own = key(title).slice(0, 60);
  const add = c => {
    c.title = decodeXml(String(c.title || '')).replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
    const k = key(c.title);
    if (!k || k.length < 15 || seen.has(k) || k.startsWith(own) || titleSimilarity(c.title, title) >= 0.9) return;
    seen.add(k);
    cands.push(c);
  };
  for (const x of epmc.flat()) if (x.abstractText) add({ title: String(x.title).replace(/<[^>]+>/g, '').replace(/\.$/, ''), abstract: String(x.abstractText).replace(/<[^>]+>/g, ' '), year: +x.pubYear || null, journal: x.journalInfo?.journal?.title || x.journalTitle || null, doi: x.doi || null, url: x.doi ? `https://doi.org/${x.doi}` : x.pmid ? `https://pubmed.ncbi.nlm.nih.gov/${x.pmid}/` : null, via: 'Europe PMC' });
  // Google's results: the page title and snippet; a paper Europe PMC also has gets its abstract from there
  const hits = google.flatMap(r => (r.ok ? r.results || [] : [])).filter(h => h.title && !/\b(?:pdf|scholar\.google|wikipedia|youtube)\b/i.test(h.url || ''));
  const enrich = await Promise.all(hits.slice(0, 12).filter(h => !seen.has(key(h.title))).map(h => N.epmcSearch(`TITLE:"${String(h.title).replace(/["|]/g, ' ').replace(/\s*[-|–]\s*[^-|–]*$/, '').slice(0, 150)}"`, 1, true).then(r => [h, r[0]])));
  for (const [h, x] of enrich) {
    if (x?.abstractText && titleSimilarity(x.title, h.title) >= 0.7) add({ title: String(x.title).replace(/<[^>]+>/g, '').replace(/\.$/, ''), abstract: String(x.abstractText).replace(/<[^>]+>/g, ' '), year: +x.pubYear || null, journal: x.journalInfo?.journal?.title || x.journalTitle || null, doi: x.doi || null, url: h.url, via: 'Google' });
    else add({ title: h.title, abstract: h.snippet || '', year: null, journal: (h.url || '').replace(/^https?:\/\/(?:www\.)?([^/]+).*$/, '$1'), doi: null, url: h.url, via: 'Google' });
  }
  // a narrow topic (the exact title and its phrases find fewer than three papers, manuscript 16269 on 15 Dec 2026): the
  // search widened to the title's main words and each keyword with the title's first main word
  if (cands.length < 3) {
    const SKIP = /^(?:the|and|for|with|from|into|effect|effects|role|study|evaluation|analysis|assessment|using|based|among|between|patients?|novel|new|potential|its|their|via|on|of|in|a|an|to|by|at)$/i;
    const main = (title.match(/[\p{L}][\p{L}\p{N}-]{2,}/gu) || []).filter(w => !SKIP.test(w));
    const kws = String(meta.keywords || '').split(/[;,]/).map(k => k.trim()).filter(k => k.length > 2).slice(0, 4);
    const wide = uniq([main.slice(0, 4).join(' '), main.slice(0, 3).join(' '), main.slice(-3).join(' '), ...kws.map(k => `${main[0] || ''} ${k}`.trim())].filter(q => q.split(' ').length >= 2));
    const more = await Promise.all(wide.map(q => N.epmcSearch(q, 15, true).catch(() => [])));
    for (const x of more.flat()) if (x.abstractText) add({ title: String(x.title).replace(/<[^>]+>/g, '').replace(/\.$/, ''), abstract: String(x.abstractText).replace(/<[^>]+>/g, ' '), year: +x.pubYear || null, journal: x.journalInfo?.journal?.title || x.journalTitle || null, doi: x.doi || null, url: x.doi ? `https://doi.org/${x.doi}` : x.pmid ? `https://pubmed.ncbi.nlm.nih.gov/${x.pmid}/` : null, via: 'Europe PMC' });
  }
  if (!cands.length) return { error: 'No related published paper was found', none: true };
  // ranked by meaning (Workers AI embeddings), else by the specific words shared (TF-IDF over words and word pairs)
  const mineText = `${title}. ${abstract}`;
  const pool = cands.slice(0, 80);
  const E = require('../tools/embed');
  const model = W_EMBED();
  const vecs = model ? await E.embedWith(model, [mineText, ...pool.map(c => `${c.title}. ${c.abstract}`)].map(t => t.slice(0, 2000))) : null;
  if (vecs) pool.forEach((c, i) => { c.similarity = Math.round(E.dot(vecs[0], vecs[i + 1]) * 1000) / 1000; });
  else {
    const terms = t => { const w = N.tokens(t); return [...w, ...w.slice(1).map((x, i) => `${w[i]}_${x}`)]; };
    const v = N.tfidf([terms(`${title} ${title} ${abstract}`), ...pool.map(c => terms(`${c.title} ${c.title} ${c.abstract}`))]);
    pool.forEach((c, i) => { c.similarity = Math.round(N.cosine(v[0], v[i + 1]) * 1000) / 1000; });
  }
  pool.sort((a, b) => b.similarity - a.similarity);
  return { papers: pool.slice(0, 5), checked: cands.length, ranking: vecs ? 'meaning' : 'words', sources: web ? `Google (${WS.provider()}) and Europe PMC` : 'Europe PMC (no web search key set)', queries };
}
// the embedding model of the Workers AI ranking (the Similarity Report's paraphrase model): off when Workers AI is not set up
const W_EMBED = () => (require('../workersAi').enabled() ? (require('../workersAi').modelName(process.env.GALLEY_EMBED_MODEL) || '@cf/baai/bge-large-en-v1.5') : null);
const CONCLUSION_WORDS = new Set(('observed found showed suggest suggests suggested indicate indicates indicated demonstrate demonstrated revealed given containing finding findings period design regimen ' +
  'significant significantly higher lower increased decreased improved reduced compared patients group groups further future potential promising effective associated association').split(' '));
/** The conclusion compared with each paper's: shared specific words (TF-IDF cosine over words and word pairs) */
function conclusionOverlap(mine, papers, study = '') {
  const N = require('../checks/novelty');
  const terms = t => { const w = N.tokens(t); return [...w, ...w.slice(1).map((x, i) => `${w[i]}_${x}`)]; };
  const vec = N.tfidf([terms(mine), ...papers.map(p => terms(conclusionOf(p.abstract)))]);
  // the conclusion's specific words that none of the five papers' titles and abstracts contain: the study's own subject
  // words (in its title or twice in its abstract), not the wording of a conclusion ("observed", "given", "period")
  const studyWords = N.tokens(study);
  const subject = w => studyWords.filter(x => x === w).length >= 2 && !CONCLUSION_WORDS.has(w);
  const theirs = new Set(papers.flatMap(p => N.tokens(`${p.title} ${p.abstract || ''}`)));
  const fresh = uniq(N.tokens(mine).filter(w => w.length >= 5 && !theirs.has(w) && subject(w)));
  return { overlap: papers.map((p, i) => Math.round(N.cosine(vec[0], vec[i + 1]) * 100) / 100), fresh };
}
async function aiNovelty({ title, conclusion, papers }) {
  const W = require('../workersAi');
  const model = W.modelName(process.env.GALLEY_AI_MODEL) || '@cf/meta/llama-4-scout-17b-16e-instruct';
  if (!W.enabled()) return null;
  const schema = {
    type: 'object',
    properties: { sameConclusionAs: { type: 'integer' }, whatIsNew: { type: 'string' }, establishedKnowledge: { type: 'boolean' }, knownReason: { type: 'string' } },
    required: ['sameConclusionAs', 'whatIsNew', 'establishedKnowledge', 'knownReason'], additionalProperties: false
  };
  const system = `You compare the conclusion of a manuscript in pharmaceutical sciences with the five closest published papers.
sameConclusionAs: the number (1-5) of a paper that already reached the same conclusion (same intervention or exposure, same population or model, same main finding), else 0.
whatIsNew: one or two sentences saying what the manuscript's conclusion adds to the five papers (new population, model, method, combination, comparison or finding), or, when a paper already reached it, which paper and what is the same. Name papers by number and first title words.
establishedKnowledge: true when the conclusion only restates established knowledge (textbook pharmacology, a well-known mechanism or effect reported many times) or a minor variation of earlier work presented as new; knownReason: one short sentence.
Answer with JSON only, following this schema: ${JSON.stringify(schema)}`;
  const user = `Manuscript: ${title}\nConclusion: ${clip(conclusion, 1500)}\n\n${papers.map((p, i) => `${i + 1}. ${p.title} (${[p.journal, p.year].filter(Boolean).join(', ')})\nConclusion: ${clip(conclusionOf(p.abstract), 700)}`).join('\n\n')}`;
  try {
    const r = await W.chat({ model, system, user, schema, maxTokens: 800, timeout: Number(process.env.GALLEY_AI_TIMEOUT_MS) || 45000 });
    const j = r.json;
    return j && Number.isInteger(j.sameConclusionAs) && typeof j.whatIsNew === 'string' && j.whatIsNew.trim() ? { ...j, model } : null;
  } catch (e) { console.warn(`[galley] AI novelty reading unavailable: ${e.message.slice(0, 160)}`); return null; }
}

// ------------------------------------------------------------------ the figures of the Word file, for review

/**
 * Each figure with the pictures the Word file holds for it: a picture belongs to the nearest figure caption, the one
 * under it or, when that is nearer, the one above it (captions placed above their figures). -> [{ n, caption, pics:
 * [{ name, format, width, height, dpi, thumb: Buffer | null }] }] (n null: pictures near no caption). Logos and symbols
 * (narrower than an inch in print or 80 pixels) are left out.
 */
async function figuresOf(word, caps, { readable = false } = {}) {
  if (!word?.pics?.length || !word.media) return [];
  let sharp = null;
  try { sharp = require('sharp'); } catch (e) { /* no thumbnails */ }
  // a caption matched by its letters and digits: the Word paragraph has non-breaking spaces and hyphens where the text
  // has plain ones (G.P manuscript, 10 Dec 2026: every picture listed "near no figure caption")
  const capKey = s => String(s || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
  const capAt = [];
  word.paras.forEach((p, i) => { const t = capKey(p.text); const c = t && caps.find(x => capKey(x.text) === t); if (c && !capAt.some(x => x.n === c.n)) capAt.push({ at: i, n: c.n, caption: c.text }); });
  const out = new Map(caps.map(c => [c.n, { n: c.n, to: c.to, caption: clip(c.text, 400), pics: [] }]));
  const loose = { n: null, caption: '', pics: [] };
  const seen = new Set(), kept = [];
  for (const pic of word.pics.slice(0, 80)) {
    // (the same picture used again elsewhere is shown there too; a picture and its copy in one paragraph once)
    if (seen.has(`${pic.file}@${pic.at}`)) continue;
    seen.add(`${pic.file}@${pic.at}`);
    const buf = await word.media(pic.file).catch(() => null);
    if (!buf) continue;
    if (pic.chart) {
      const chart = readChart(buf.toString('utf8'));
      if (!chart) continue;
      const info = { name: path.basename(pic.file), format: 'Word chart', width: null, height: null, dpi: null, thumb: null, chart, at: pic.at };
      if (sharp) info.thumb = await sharp(Buffer.from(chartSvg(chart))).jpeg({ quality: 80 }).toBuffer().catch(() => null);
      kept.push(info);
      continue;
    }
    const info = { name: path.basename(pic.file), format: path.extname(pic.file).slice(1).toUpperCase().replace('JPEG', 'JPG'), width: null, height: null, dpi: null, thumb: null };
    if (sharp) {
      try {
        const md = await sharp(buf, { failOn: 'none' }).metadata();
        info.width = md.width || null; info.height = md.height || null;
        info.thumb = await sharp(buf, { failOn: 'none' }).flatten({ background: '#ffffff' }).resize({ width: 520, height: 520, fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 72 }).toBuffer();
        // a larger copy for the AI reading of the figure (panel letters, axis labels, printed values): not stored
        if (readable) info.full = await sharp(buf, { failOn: 'none' }).flatten({ background: '#ffffff' }).resize({ width: 1280, height: 1280, fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 85 }).toBuffer();
      } catch (e) { /* EMF / WMF and unreadable pictures: listed without a thumbnail */ }
    }
    if ((pic.inches != null && pic.inches < 1) || (info.width != null && info.width < 80)) continue;
    if (info.width && pic.inches) info.dpi = Math.round(info.width / pic.inches);
    info.at = pic.at;
    kept.push(info);
    if (seen.size >= 40) break;
  }
  // the document's way: captions under their pictures (most captions have a picture just before them) or above them
  const near = (c, dir) => kept.some(x => (dir < 0 ? x.at < c.at && c.at - x.at <= 3 : x.at > c.at && x.at - c.at <= 3));
  const under = capAt.filter(c => near(c, -1)).length >= capAt.filter(c => near(c, 1)).length;
  for (const info of kept) {
    const below = capAt.find(c => c.at >= info.at), above = [...capAt].reverse().find(c => c.at < info.at);
    const c = under ? below || above : above || below;
    delete info.at;
    (c ? out.get(c.n) : loose).pics.push(info);
  }
  return [...[...out.values()].sort((a, b) => a.n - b.n), ...(loose.pics.length ? [loose] : [])];
}

/** A Word chart drawn as a picture for the review (its data, not Word's look): columns, bars, lines or points with the
 * axis titles. -> SVG text */
function chartSvg(c) {
  const W = 520, H = 360, L = 64, R = 14, T = c.title ? 30 : 14, B = 70;
  const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const ser = c.series.map(s => ({ ...s, v: s.vals.map(Number) }));
  const all = ser.flatMap(s => s.v.map((v, i) => v + (Number(s.errs[i] ?? s.errs[0]) || 0))).filter(Number.isFinite);
  // columns and bars stand on zero; lines and points use the data's own range (0.029-0.033 was drawn as a flat line)
  const fin = ser.flatMap(s => s.v).filter(Number.isFinite);
  const bars = /column|bar|chartex/.test(c.kind);
  const dmin = fin.length ? Math.min(...fin) : 0, dmax = all.length ? Math.max(...all) : 1;
  const pad = (dmax - dmin) * 0.1 || Math.abs(dmax) * 0.1 || 1;
  const lo = bars ? Math.min(0, dmin) : dmin - pad, hi = bars ? Math.max(dmax, lo + 1) : dmax + pad;
  const y = v => T + (H - T - B) * (1 - (v - lo) / (hi - lo));
  const COL = ['#2563eb', '#dc2626', '#16a34a', '#d97706', '#7c3aed', '#0891b2', '#db2777', '#4b5563'];
  const cats = (ser.find(s => s.cats.length)?.cats || ser[0].v.map((x, i) => String(i + 1)));
  const n = Math.max(1, ...ser.map(s => s.v.length));
  const slot = (W - L - R) / n;
  let g = '';
  ser.forEach((s, k) => {
    if (/column|bar|chartex/.test(c.kind)) {
      const bw = slot * 0.8 / ser.length;
      s.v.forEach((v, i) => {
        if (!Number.isFinite(v)) return;
        const x = L + i * slot + slot * 0.1 + k * bw, e = Number(s.errs[i] ?? s.errs[0]) || 0;
        g += `<rect x="${x}" y="${Math.min(y(v), y(0))}" width="${bw * 0.9}" height="${Math.abs(y(0) - y(v))}" fill="${COL[k % 8]}"/>`;
        if (e) g += `<line x1="${x + bw * 0.45}" x2="${x + bw * 0.45}" y1="${y(v + e)}" y2="${y(v - e)}" stroke="#111"/>`;
      });
    } else {
      const p = s.v.map((v, i) => (Number.isFinite(v) ? `${L + (i + 0.5) * slot},${y(v)}` : null)).filter(Boolean);
      if (c.kind !== 'scatter') g += `<polyline points="${p.join(' ')}" fill="none" stroke="${COL[k % 8]}" stroke-width="2"/>`;
      g += p.map(q => `<circle cx="${q.split(',')[0]}" cy="${q.split(',')[1]}" r="3" fill="${COL[k % 8]}"/>`).join('');
    }
  });
  const ticks = [0, 0.25, 0.5, 0.75, 1].map(f => lo + (hi - lo) * f).map(v => `<text x="${L - 6}" y="${y(v) + 4}" text-anchor="end" font-size="11">${+v.toPrecision(3)}</text>`).join('');
  const labs = cats.slice(0, n).map((t, i) => `<text x="${L + (i + 0.5) * slot}" y="${H - B + 14}" text-anchor="end" font-size="10" transform="rotate(-35 ${L + (i + 0.5) * slot} ${H - B + 14})">${esc(String(t).slice(0, 18))}</text>`).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" font-family="Arial, sans-serif"><rect width="100%" height="100%" fill="#fff"/>
    ${c.title ? `<text x="${W / 2}" y="18" text-anchor="middle" font-size="13" font-weight="bold">${esc(c.title.slice(0, 70))}</text>` : ''}
    <line x1="${L}" y1="${T}" x2="${L}" y2="${H - B}" stroke="#333"/><line x1="${L}" y1="${y(lo)}" x2="${W - R}" y2="${y(lo)}" stroke="#333"/>${ticks}${labs}${g}
    ${c.yTitle ? `<text x="14" y="${(T + H - B) / 2}" text-anchor="middle" font-size="12" transform="rotate(-90 14 ${(T + H - B) / 2})">${esc(c.yTitle.slice(0, 50))}</text>` : ''}
    ${c.xTitle ? `<text x="${(L + W) / 2}" y="${H - 6}" text-anchor="middle" font-size="12">${esc(c.xTitle.slice(0, 60))}</text>` : ''}</svg>`;
}

/**
 * The pictures of the figures read by a vision model (Workers AI): each picture's panel letters (where and whether
 * bold), axis titles and the numbers printed in it. Nothing is spent when Workers AI is not set up. Mutates each
 * picture: pic.read = { kind, panels: [{ label, corner, bold }], yAxis, xAxis, values, quality, agrees, problem, quote } ;
 * and removes pic.full. sentences: Map(figure number -> the Results sentences citing it), for the trend question.
 */
async function readFigures(figs, { sentences = new Map() } = {}) {
  const pics = figs.filter(f => f.n != null).flatMap(f => f.pics.filter(p => p.full).map(p => ({ f, p })));
  const W = require('../workersAi');
  const model = W.modelName(process.env.GALLEY_VISION_MODEL) || W.modelName(process.env.GALLEY_AI_MODEL) || '@cf/meta/llama-4-scout-17b-16e-instruct';
  const on = W.enabled() && process.env.GALLEY_FIGURE_AI !== 'off';
  const todo = on ? pics.slice(0, Number(process.env.GALLEY_FIGURE_AI_MAX) || 30) : [];
  const schema = { type: 'object', additionalProperties: false, required: ['kind', 'panels', 'yAxis', 'xAxis', 'values', 'quality', 'agrees', 'problem', 'quote'], properties: {
    kind: { type: 'string', enum: ['graph', 'photo', 'micrograph', 'diagram', 'structure', 'network', 'table', 'other'] },
    panels: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['label', 'corner', 'bold'], properties: { label: { type: 'string' }, corner: { type: 'string', enum: ['top-left', 'top-right', 'bottom-left', 'bottom-right', 'top-centre', 'elsewhere'] }, bold: { type: 'boolean' } } } },
    yAxis: { type: 'string' }, xAxis: { type: 'string' }, values: { type: 'array', items: { type: 'string' } },
    quality: { type: 'string', enum: ['sharp', 'blurred', 'pixelated', 'distorted'] }, agrees: { type: 'string', enum: ['yes', 'no', 'unclear'] }, problem: { type: 'string' }, quote: { type: 'string' } } };
  const system = 'You read one figure of a scientific manuscript for a journal\'s galley proof. Report only what is drawn in the picture; never guess. '
    + 'panels: the panel letters drawn in the picture (A, B, a, b, (A) ...), with the corner of its own panel each one stands in, and bold: true only when its strokes are clearly thicker than the tick numbers and other text; [] when none is drawn. '
    + 'yAxis / xAxis: the axis titles exactly as written, with their units; the Y-axis title is usually written vertically (rotated 90 degrees) along the left axis: read it too. "" only when the picture has no axes or truly no title on that axis; with several panels give the first panel\'s. '
    + 'values: the numbers printed inside the plot as data labels or annotations (not the axis tick numbers, not panel letters); [] when none. '
    + 'quality: "sharp" unless the picture is clearly blurred, pixelated (blocky, jagged text) or distorted (stretched or squashed shapes, circles drawn as ovals, letters too wide or narrow). '
    + 'agrees: when Results sentences are given, "no" if a sentence claims an increase, decrease, peak, plateau, ranking or significant difference that the figure plainly does not show (or shows the opposite), "yes" if the figure shows what the sentences claim, "unclear" if they make no claim the picture could check or no sentences are given. '
    + 'problem: one sentence ("" unless agrees is no). quote: the disagreeing sentence copied word for word ("" unless agrees is no).';
  const deadline = Date.now() + (Number(process.env.GALLEY_FIGURE_AI_TIMEOUT_MS) || 120000);
  let next = 0, failed = 0;
  const work = async () => {
    while (next < todo.length && Date.now() < deadline && failed < 3) {
      const { f, p } = todo[next++];
      try {
        const said = (sentences.get(f.n) || []).slice(0, 6);
        const r = await W.chat({ model, system, schema, maxTokens: 900, timeout: 45000, reasoning: null,
          user: [{ type: 'text', text: `Figure ${f.n} of the manuscript. Its caption: ${clip(f.caption, 600)}\n${said.length ? `Results sentences citing it: ${said.map(x => `“${clip(x, 300)}”`).join(' ')}` : 'No Results sentences cite it.'}` }, { type: 'image_url', image_url: { url: `data:image/jpeg;base64,${p.full.toString('base64')}` } }] });
        const j = r.json;
        if (j && Array.isArray(j.panels)) p.read = { kind: j.kind, panels: j.panels.slice(0, 12).map(x => ({ label: String(x.label || '').replace(/[^A-Za-z]/g, '').slice(0, 2), corner: x.corner, bold: !!x.bold })).filter(x => x.label), yAxis: clip(String(j.yAxis || ''), 120), xAxis: clip(String(j.xAxis || ''), 120), values: (j.values || []).map(String).filter(v => /\d/.test(v)).slice(0, 60),
          quality: j.quality || 'sharp', agrees: j.agrees || 'unclear', problem: clip(String(j.problem || ''), 300), quote: clip(String(j.quote || ''), 400), model };
      } catch (e) { failed++; console.warn(`[galley] figure reading unavailable: ${e.message.slice(0, 160)}`); }
    }
  };
  await Promise.all(Array.from({ length: Math.min(4, todo.length) }, work));
  for (const { p } of pics) delete p.full;
  for (const f of figs) for (const p of f.pics) delete p.full;
  return todo.filter(x => x.p.read).length;
}

/** The manuscript's version: typed, else from the file name ("16128-R1", "Revised 2", "V3", "2nd revision"), else the
 * number of this manuscript's checklists so far plus one (given by the route), else 1 */
function versionOf(filename, given) {
  const n = String(filename || '').replace(/.[a-z0-9]+$/i, '');
  const m = n.match(/(?:^|[-_s.(])(?:R|V|Rev(?:ision|ised)?|Version|Ver)[-_s.]?(d{1,2})(?=$|[-_s.)])/i) || n.match(/(d)(?:st|nd|rd|th)[-_s]*(?:revision|version|revised)/i);
  if (m) return m[1];
  if (/revised|revision/i.test(n)) return '2';
  return String(given || 1);
}

/**
 * The supplementary files the manuscript links to instead of containing them ("Supplementary data
 * https://pjps.pk/uploads/2026/10/SUP1792743159.pdf", 15 Dec 2026): each linked PDF or Word file under the
 * Supplementary heading is downloaded (at most 3, 20 MB each, 20 s) and read as an uploaded supplementary file would be
 */
async function linkedSupplements(body) {
  if (/^(?:off|0|false|no)$/i.test(process.env.GALLEY_SUPP_LINKS || '')) return [];
  const sec = body.match(/\n\s*(?:supplementary|supporting)\s+(?:materials?|data|information|files?)\s*:?\s*\n([\s\S]{0,1500})/i);
  const urls = uniq((sec ? sec[1].split(/\n\s*(?:references?|bibliography)\s*\n/i)[0] : '').match(/https?:\/\/[^\s<>"')\]]+/g) || []).slice(0, 3);
  const out = [];
  for (const url of urls) {
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(20000), redirect: 'follow' });
      if (!r.ok) continue;
      const buf = Buffer.from(await r.arrayBuffer());
      if (!buf.length || buf.length > 20 * 1024 * 1024) continue;
      const ext = buf.slice(0, 5).toString() === '%PDF-' ? 'pdf' : buf.slice(0, 2).toString() === 'PK' ? 'docx' : null;
      if (!ext) continue;
      const name = `${decodeURIComponent(url.split('/').pop().split('?')[0]).replace(/\.[a-z0-9]+$/i, '') || 'supplementary'}.${ext}`;
      const d = await P.extractDocument(buf, name);
      if ((d.text || '').trim().length > 50) out.push({ name, text: d.text, tables: [], url });
    } catch { /* an unreachable link is reported as a missing file */ }
  }
  return out;
}

/** The sentences of a text: split at sentence ends and paragraph ends, without the figure and table captions (a paragraph
 * without a full stop was read as one "sentence" with the captions after it, 10 Dec 2026) */
const sentencesOf = text => String(text || '').split(/(?<=[.!?])\s+(?=[A-Z(])|\n+/).map(s => s.trim())
  .filter(s => s && !/^(?:fig(?:ure)?s?\.?|table)\s*S?\d+[A-Za-z]{0,2}(?:\s*[-–]\s*\d+[A-Za-z]{0,2})?\s*[.:]/i.test(s));

/**
 * What the Results text says about each figure or table: per number, the sentences citing it and the values quoted with
 * it (a number belongs to the citation after it; a sentence's only citation at its start takes the values after it).
 * p-values, test statistics and the usual significance levels are not values. -> Map(n -> { sentences, values: [{ x, s }] })
 */
function quotesOf(text, kind) {
  const out = new Map();
  const at = n => { if (!out.has(n)) out.set(n, { sentences: [], values: [] }); return out.get(n); };
  for (const s of sentencesOf(text)) {
    if ((s.match(/\t/g) || []).length >= 3 || /\bequation\b/i.test(s) || (s.match(/\d\s*[A-Z]{0,2}\s*[+−–-]\s*\d+\.\d+/g) || []).length >= 3) continue;
    const cites = [...s.matchAll(/\bTables?\s*(\d+)|\bFig(?:ure)?s?\.?\s*(\d+)/gi)];
    let from = 0;
    cites.forEach((c, ci) => {
      let seg = s.slice(from, c.index);
      from = c.index + c[0].length;
      const n = kind === 'table' ? c[1] : c[2];
      if (!n) return;
      if (!/\d\.\d|\d\s*%/.test(seg) && ci === cites.length - 1) seg = s.slice(from);
      const q = at(+n);
      if (!q.sentences.includes(s)) q.sentences.push(s);
      for (const v of seg.matchAll(/(?<![\w.])\d+\.\d+(?:\s*%)?|(?<![\w.])\d+\s*%/g)) {
        if (/(?:\bp|\bP|[χtFrZ]²?|df|R²?|r)\s*[=<>≤≥]\s*$/.test(seg.slice(Math.max(0, v.index - 6), v.index))) continue;
        const x = v[0].replace(/\s+/g, '');
        if (/^0\.0[15]$|^0\.001$/.test(x) || q.values.some(y => y.x === x)) continue;
        q.values.push({ x, s });
      }
    });
  }
  return out;
}

/**
 * A table's own arithmetic -> { checked, issues: [{ text, major }] }: each "n (%)" (or an n and a % column side by side)
 * against its denominator (the column's "n = 86", the row's N column, else the block's sum), "Total" rows against the
 * rows above, a change / difference / fold-change column against the two columns before it, and the GRIM test of mean
 * scores (an integer scale's mean is some k / n). A last-digit rounding is minor, more is a calculation error
 */
function tableArithmetic(t, name) {
  const rows = t.rows || [];
  const issues = [];
  let checked = 0;
  if (rows.length < 2) return { checked, issues };
  const lead = c => { const m = String(c || '').replace(/[↑↓]/g, '').match(/^\s*([−–-]?\d+(?:\.\d+)?)/); return m ? { v: Number(m[1].replace(/[−–]/, '-')), dp: (m[1].split('.')[1] || '').length } : null; };
  const nPct = c => { const m = String(c || '').match(/^\s*(\d+)\s*\(\s*(\d+(?:\.\d+)?)\s*%?\s*\)\s*[*†‡#]?\s*$/); return m ? { n: +m[1], pct: +m[2], dp: (m[2].split('.')[1] || '').length, raw: m[2] } : null; };
  const width = Math.max(...rows.map(r => r.length));
  // the header rows: the first rows without data ("n (%)", "mean ± SD" or plain number cells)
  const isData = r => r.slice(1).some(c => nPct(c) || /\d\s*±\s*\d/.test(c) || /^\s*\d+(?:\.\d+)?\s*%?\s*\*?$/.test(c));
  let h = 0;
  while (h < rows.length - 1 && h < 3 && !isData(rows[h])) h++;
  const head = Array.from({ length: width }, (x, j) => rows.slice(0, Math.max(1, h)).map(r => r[j] || '').join(' ').replace(/\s+/g, ' ').trim());
  const colN = head.map(x => { const m = x.match(/\b[nN]\s*=\s*(\d+)/); return m ? +m[1] : null; });
  const tableN = (() => { const m = `${t.caption || ''} ${head.join(' ')}`.match(/\b[nN]\s*=\s*\d+/g); return m && m.length === 1 ? +m[0].match(/\d+/)[0] : null; })();
  const nCol = head.findIndex(x => /^\s*N\s*$/.test(x));
  const label = r => clip(r.find(c => c && !/^\s*[-–]?\s*$/.test(c)) || '', 50);
  const off = (want, got, dp) => {
    const d = Math.abs(want - got);
    return d <= 0.5 * 10 ** -dp + 1e-9 ? null : { major: d > Math.max(0.15, 10 ** -dp + 1e-9) };
  };
  // blocks: the rows of one variable ("Age (Years)" then its rows; "PD-1-IC" over High, Intermediate, Low)
  const body = rows.slice(h);
  const blocks = [];
  let cur = [];
  body.forEach((r, i) => {
    if (!isData(r)) { if (cur.length) blocks.push(cur); cur = []; }
    else if (r[0] && cur.length && (cur.some(x => !x[0]) || (body[i + 1] && !body[i + 1][0]))) { blocks.push(cur); cur = [r]; }
    else cur.push(r);
  });
  if (cur.length) blocks.push(cur);
  // 1. "n (%)" cells
  for (let j = 1; j < width; j++) {
    for (const b of blocks) {
      const cells = b.map(r => ({ r, c: nPct(r[j]) })).filter(x => x.c);
      if (!cells.length) continue;
      const sum = cells.reduce((s, x) => s + x.c.n, 0), pSum = cells.reduce((s, x) => s + x.c.pct, 0);
      let blockN = null;
      for (const { r, c } of cells) {
        const rowN = nCol >= 0 ? lead(r[nCol])?.v : null;
        if (rowN) blockN = rowN;
        const cands = [colN[j], blockN, tableN].filter(Boolean);
        if (!cands.length && cells.length >= 2 && Math.abs(pSum - 100) <= 1.5) cands.push(sum);
        if (!cands.length) continue;
        checked++;
        const fits = cands.map(N => off((c.n / N) * 100, c.pct, c.dp));
        if (fits.some(f => !f)) continue;
        const major = fits.every(f => f.major), N = cands[0];
        issues.push({ major, text: `${name}, ${label(r)} – ${clip(head[j], 40)}: ${c.n} (${c.raw}%) but ${c.n}/${N} is ${((c.n / N) * 100).toFixed(c.dp)}%${major ? '' : ' (rounding)'}` });
      }
    }
  }
  // 1b. an "n" column and a "%" column side by side (each block's n summed as the denominator, unless the column says n =)
  for (let j = 1; h && j < width - 1; j++) {
    if (!/^\s*n\s*$/i.test(rows[h - 1][j] || '') || !/^\s*%\s*$/.test(rows[h - 1][j + 1] || '')) continue;
    for (const b of blocks) {
      const cells = b.map(r => ({ r, n: lead(r[j]), p: lead(r[j + 1]) })).filter(x => x.n && x.p && Number.isInteger(x.n.v));
      if (cells.length < 2) continue;
      const N = colN[j] || cells.reduce((s, x) => s + x.n.v, 0);
      if (!N) continue;
      for (const x of cells) {
        checked++;
        const f = off((x.n.v / N) * 100, x.p.v, x.p.dp);
        if (f) issues.push({ major: f.major, text: `${name}, ${label(x.r)} – ${clip(head[j], 40)}: n = ${x.n.v}, ${x.p.v.toFixed(x.p.dp)}% but ${x.n.v}/${N} is ${((x.n.v / N) * 100).toFixed(x.p.dp)}%${f.major ? '' : ' (rounding)'}` });
      }
    }
  }
  // 2. a Total row: the sum of the rows above it (back to the header or a row without data). An ANOVA table's Total is
  // not the sum of its rows (a lack-of-fit and pure-error row are parts of the residual)
  const intOf = c => nPct(c)?.n ?? (/^\s*\d+\s*$/.test(c || '') ? +c : null);
  const anova = /\bdf\b|degrees? of freedom|sum of squares|mean squares?|\bF[- ]?value\b|lack of fit|residual/i.test(`${head.join(' ')} ${body.map(r => r[0]).join(' ')}`);
  body.forEach((r, i) => {
    if (anova || !/^\s*total\b/i.test(r[0] || '')) return;
    const above = [];
    for (let k = i - 1; k >= 0 && isData(body[k]) && !/^\s*total\b/i.test(body[k][0] || ''); k--) above.unshift(body[k]);
    if (above.length < 2) return;
    for (let j = 1; j < width; j++) {
      const tot = intOf(r[j]), parts = above.map(x => intOf(x[j]));
      if (tot == null || parts.some(p => p == null)) continue;
      checked++;
      const s = parts.reduce((a, b) => a + b, 0);
      if (s !== tot) issues.push({ major: true, text: `${name}, ${clip(head[j], 40)}: Total ${tot} but the rows above add up to ${s} (${parts.join(' + ')})` });
    }
  });
  // 3. a change / difference / fold-change column against the two numeric columns before it ("95% CI of the difference"
  // is an interval, not a difference)
  head.forEach((x, j) => {
    const diff = /Δ|\bchange\b|\bdifference\b|\bdiff\.?(?!\w)|\bdelta\b/i.test(x) && !/^\s*(?:95\s*%\s*)?(?:CI|confidence)|%\s*change|percent/i.test(x);
    const fold = /\bfold\b/i.test(x);
    if ((!diff && !fold) || j < 2) return;
    for (const r of body) {
      const c = lead(r[j]), a = lead(r[j - 2]), b = lead(r[j - 1]);
      if (!c || !a || !b || /\bp\b|effect|CI/i.test(`${head[j - 2]} ${head[j - 1]}`)) continue;
      checked++;
      if (diff) {
        const tol = 0.5 * 10 ** -c.dp + 0.5 * 10 ** -a.dp + 0.5 * 10 ** -b.dp + 1e-9;
        if (Math.abs(Math.abs(c.v) - Math.abs(b.v - a.v)) > tol) issues.push({ major: true, text: `${name}, ${label(r)} – ${clip(x, 40)}: ${r[j].trim()} but ${b.v} − ${a.v} = ${(b.v - a.v).toFixed(Math.max(a.dp, b.dp))}` });
      } else if (a.v && Math.abs(c.v - b.v / a.v) > Math.max(0.5 * 10 ** -c.dp, 0.02 * Math.abs(b.v / a.v))) {
        issues.push({ major: true, text: `${name}, ${label(r)} – ${clip(x, 40)}: ${r[j].trim()} but ${b.v} / ${a.v} = ${(b.v / a.v).toFixed(Math.max(2, c.dp))}` });
      }
    }
  });
  // 4. GRIM: the mean of a whole-number score (a scale, a count) over the column's n is some k / n
  let lastLabel = '';
  for (const r of body) {
    if (r[0]) lastLabel = r[0];
    if (!/\b(?:scores?|scale|likert|number of|no\. of)\b/i.test(lastLabel)) continue;
    for (let j = 1; j < width; j++) {
      const N = colN[j];
      const m = String(r[j] || '').match(/^\s*(\d+\.(\d{1,2}))\s*±/);
      if (!N || !m || N >= 10 ** m[2].length) continue;
      const v = +m[1], d = m[2].length, k = Math.round(v * N);
      checked++;
      if (![k - 1, k, k + 1].some(x => Math.abs(+(x / N).toFixed(d) - v) < 1e-9)) issues.push({ major: false, text: `${name}, ${clip(lastLabel, 40)} – ${clip(head[j], 40)}: a mean of ${m[1]} is not possible for whole-number scores of ${N} participants (GRIM test)` });
    }
  }
  return { checked, issues };
}

const UNIT_OF =s => (String(s || '').match(/[([]\s*([^()[\]]{1,30}?)\s*[)\]]\s*$/) || String(s || '').match(/,\s*([^,]{1,20})$/) || [])[1] || '';
const normUnit = u => String(u || '').toLowerCase().replace(/\s+/g, '').replace(/μ|µ/g, 'u').replace(/[·⋅]/g, '.').replace(/litre|liter/g, 'l');
const CONTENT = w => w.length >= 4 && !/^(?:with|from|that|this|than|were|each|after|time|value|values|level|levels|rate|unit|units|total|mean|data)$/.test(w);

/**
 * The three figure points answered from the figures' data: Word charts' own values and axis titles, and the vision
 * reading of the pictures. figs: figuresOf() with readFigures() done; results: the Results text; caps: the captions;
 * main: the main text. -> { values, panels, axes } answers, each null when nothing could be read for it
 */
function figureChecks(figs, { results, caps, main, withoutTables }) {
  const capOf = n => caps.find(c => n >= c.n && n <= c.to)?.body || '';
  const out = { values: null, panels: null, axes: null };
  const numbered = figs.filter(f => f.n != null && f.pics.length);
  const charts = numbered.filter(f => f.pics.some(p => p.chart));
  const read = numbered.filter(f => f.pics.some(p => p.read));
  if (!charts.length && !read.length) return out;
  const ai = read.length > 0;
  const tag = n => `Fig. ${n}`;
  // ---- the values the Results quote from each figure: a Word chart's data, or the numbers printed in a picture
  {
    const known = new Map();
    for (const f of numbered) {
      const vals = f.pics.flatMap(p => (p.chart ? p.chart.series.flatMap(s => [...s.vals, ...s.errs, ...s.cats.filter(c => /^\s*-?\d+(?:\.\d+)?\s*$/.test(c))]) : p.read?.values || []));
      const nums = numbersIn(vals.join(' | '));
      if (nums.length) for (let k = f.n; k <= (f.to || f.n); k++) known.set(k, { nums, chart: f.pics.some(p => p.chart) });
    }
    const R1 = withoutTables(results || main);
    const bad = [], good = [], seen = new Set();
    let checked = 0;
    for (const s of sentencesOf(R1)) {
      let from = 0;
      const cites = [...s.matchAll(/\bFig(?:ure)?s?\.?\s*(\d+)|\bTables?\s*\d+/gi)];
      cites.forEach((c, ci) => {
        let seg = s.slice(from, c.index);
        from = c.index + c[0].length;
        if (!c[1]) return;
        const n = +c[1], k = known.get(n);
        if (!k) return;
        // "As shown in Fig. 3, the yield was 4.52%": the values after the only citation of the sentence
        if (!/\d/.test(seg) && ci === cites.length - 1) seg = s.slice(from);
        const xs = uniq([...seg.matchAll(/(?<![\w.])\d+\.\d+(?:\s*%)?|(?<![\w.])\d+\s*%/g)].filter(v => !/(?:\bp|\bP|[χtFrZ]²?|df|R²?|r)\s*[=<>≤≥]\s*$/.test(seg.slice(Math.max(0, v.index - 6), v.index))).map(v => v[0].replace(/\s+/g, '')))
          .filter(x => !/^0\.0[15]$|^0\.001$/.test(x));
        // a percentage drawn as a fraction ("82.4%" in the text, 0.824 in the chart's data, "55%" on a 0.55 axis)
        const asFraction = x => /%$/.test(x) && hasNumber(String(+(parseFloat(x) / 100).toFixed(6)), k.nums);
        const miss = xs.filter(x => !hasNumber(x, k.nums) && !asFraction(x));
        // a sentence whose values are none of the figure's cites it for context; a picture shows only some of its values
        if (!xs.length || (xs.length >= 2 && miss.length === xs.length)) return;
        checked += k.chart ? xs.length : xs.length - miss.length;
        seen.add(n);
        if (k.chart) for (const x of miss) bad.push(`${x} (${tag(n)}): not among the chart’s values – “${clip(s, 150)}”`);
        const hit = xs.filter(x => !miss.includes(x));
        if (hit.length) good.push(`${tag(n)}: ${hit.join(', ')} found in the ${k.chart ? 'chart’s data' : 'values printed in the figure'}`);
      });
    }
    const noVals = numbered.filter(f => ![...Array((f.to || f.n) - f.n + 1)].some((x, i) => known.has(f.n + i))).map(f => f.n);
    if (checked) out.values = ans(bad.length ? 'no' : 'yes', `${bad.length ? `${bad.length} of ${checked}` : `All ${checked}`} value(s) the Results quote from ${[...seen].map(tag).join(', ')} ${bad.length ? 'are not in the figure’s data' : 'match the figure’s data'}${noVals.length ? `; ${noVals.map(tag).join(', ')} print no values` : ''}`, [...bad, ...good], charts.length && !ai ? 'auto' : 'ai');
    else if (known.size) out.values = ans(null, `Values read from ${[...known.keys()].map(tag).join(', ')}${charts.length ? ' (Word chart data)' : ''}; the Results text quotes none of them${noVals.length ? `; ${noVals.map(tag).join(', ')} print no values` : ''} – the editor compares the text with the figures`, [], 'manual');
  }
  // ---- panel letters: bold and in the top-left corner of each panel
  if (read.length) {
    const det = [];
    let withPanels = 0;
    const seenLetters = [];
    for (const f of read) {
      const cap = capOf(f.n);
      const inCap = uniq([...cap.matchAll(/\(([A-Ha-h])\)|(?:^|[\s;,.])([A-H])[:.)]\s/g)].map(m => (m[1] || m[2])));
      const ps = f.pics.filter(p => p.read).flatMap(p => p.read.panels);
      if (!ps.length && !inCap.length) continue;
      withPanels++;
      if (!ps.length) { if (inCap.length >= 2 && f.pics.filter(p => p.read).length < inCap.length) det.push(`${tag(f.n)}: the caption names panels ${inCap.join(', ')} but no panel letters are drawn in the figure`); continue; }
      // every panel drawn is described in the caption
      const undescribed = uniq(ps.map(p => p.label)).filter(l => !inCap.some(c => c.toLowerCase() === l.toLowerCase()));
      if (undescribed.length >= 1 && uniq(ps.map(p => p.label)).length >= 2) det.push(`${tag(f.n)}: panel(s) ${undescribed.join(', ')} drawn but not described in the caption`);
      // (bold is not judged: on 8 Dec 2026 the vision models called a plainly bold "A" not bold - the editor looks)
      const off = ps.filter(p => p.corner !== 'top-left');
      if (off.length) det.push(`${tag(f.n)}: panel letter(s) ${off.map(p => `${p.label} (${p.corner})`).join(', ')} not in the top-left corner`);
      const drawn = uniq(ps.map(p => p.label));
      const cases = (a => [a.some(x => /[A-Z]/.test(x)), a.some(x => /[a-z]/.test(x))]);
      const [dU, dL] = cases(drawn), [cU, cL] = cases(inCap);
      if (dU && dL) det.push(`${tag(f.n)}: panel letters in mixed case (${drawn.join(', ')}) – use one case`);
      else if (inCap.length && ((dU && cL && !cU) || (dL && cU && !cL))) det.push(`${tag(f.n)}: letters drawn as ${drawn.join(', ')} but the caption writes ${inCap.join(', ')} – use one case`);
      seenLetters.push(`${tag(f.n)}: ${drawn.join(', ')}`);
    }
    out.panels = !withPanels ? ans('na', `No panel letters in the ${read.length} figure(s) read (read by AI)`, [], 'ai')
      : det.length ? ans('no', `${det.length} panel-letter problem(s) in ${withPanels} figure(s) with panels (read by AI)`, det, 'ai')
        : ans('yes', `Panel letters in the top-left corner, in one case and described in the captions in all ${withPanels} figure(s) with panels (read by AI)`, seenLetters, 'ai');
  }
  // ---- axis titles and units against the legend and the text
  {
    const det = [], ok = [];
    const text = String(main || '').toLowerCase();
    for (const f of numbered) {
      const cap = capOf(f.n).toLowerCase();
      for (const p of f.pics) {
        const ax = p.chart ? { y: p.chart.yTitle, x: p.chart.xTitle, graph: true, how: 'chart' } : p.read ? { y: p.read.yAxis, x: p.read.xAxis, graph: p.read.kind === 'graph', how: 'AI' } : null;
        if (!ax || !ax.graph) continue;
        // (a title the vision model did not see is not reported missing: it misses some titles written vertically)
        if (!ax.y) { if (p.chart) det.push(`${tag(f.n)} (${p.name}): no Y-axis title in the chart`); continue; }
        const unit = UNIT_OF(ax.y);
        const words = (ax.y.replace(/[([][^)\]]*[)\]]/g, ' ').toLowerCase().match(/[a-z][a-z-]+/g) || []).filter(CONTENT);
        const inLegend = words.filter(w => cap.includes(w.slice(0, -1))), inText = words.filter(w => text.includes(w.slice(0, -1)));
        const u = normUnit(unit);
        const unitUsed = !u || u === '%' ? true : [cap, text].some(t => normUnit(t).includes(u));
        const probs = [];
        if (words.length && !inLegend.length && !inText.length) probs.push('its quantity is named neither in the legend nor in the text');
        if (!unitUsed) probs.push(`the unit “${unit}” is used neither in the legend nor in the text`);
        if (!unit && /\b(?:concentration|content|yield|dose|weight|time|temperature|volume|activity|level)\b/i.test(ax.y)) probs.push('no unit');
        if (probs.length) det.push(`${tag(f.n)} Y axis “${ax.y}” (${ax.how}): ${probs.join('; ')}`);
        else ok.push(`${tag(f.n)} Y axis “${ax.y}” (${ax.how})`);
      }
    }
    if (det.length || ok.length) out.axes = ans(det.length ? 'no' : 'yes', det.length ? `${det.length} Y-axis title(s) not matching the legends or the text${ai ? ' (read by AI)' : ''}` : `All ${ok.length} Y-axis titles name a quantity and unit used in the legends and the text${ai ? ' (read by AI)' : ''}`, [...det, ...ok.slice(0, 10)], ai ? 'ai' : 'auto');
  }
  return out;
}

// ------------------------------------------------------------------ the sections compared by rules

// study designs and techniques, named the same way in every section that reports them: [name, pattern]. They answer the
// cross-section points when the AI reading is not available or cannot quote its findings
const DESIGN_TERMS = [
  ['randomized design', /\brandomi[sz](?:ed|ation)\b/], ['double-blind design', /\bdouble[- ]blind/], ['placebo control', /\bplacebo\b/], ['cross-sectional design', /\bcross[- ]sectional\b/],
  ['cohort design', /\bcohort (?:study|design)\b/], ['case-control design', /\bcase[- ]control\b/], ['retrospective design', /\bretrospective(?:ly)? (?:study|analysis|design|review|cohort|chart|record|data)/], ['prospective design', /\bprospective(?:ly)? (?:study|analysis|design|cohort|observational|randomi)/],
  // ("in vivo" / "in vitro" often stand only in the abstract: the Methods say "Wistar rats", "cell culture")
  ['systematic review', /\bsystematic review\b/], ['meta-analysis', /\bmeta[- ]analys[ie]s\b/],
  ['questionnaire survey', /\bquestionnaires?\b/], ['Box-Behnken design', /\bbox[- ]behnken\b/], ['central composite design', /\bcentral composite\b/], ['factorial design', /\bfactorial design\b/]
];
const TECHNIQUES = [
  ['HPLC', /\b(?:u?hplc|high[- ]performance liquid chromatography)\b/], ['GC-MS', /\bgc[- ]?ms\b|\bgas chromatography/], ['LC-MS', /\blc[- ]?ms(?:\/ms)?\b|\bliquid chromatography[- ](?:tandem )?mass/],
  ['ELISA', /\belisa\b|\benzyme[- ]linked immunosorbent/], ['PCR', /\b(?:rt-?q?|q|real[- ]time )?pcr\b|\bpolymerase chain reaction\b/], ['Western blot', /\bwestern blot/], ['histopathology', /\bhistopatholog|\bhistolog|\bh\s*&\s*e\b|\bhaematoxylin|\bhematoxylin/],
  // (word stems: the Methods say "flow cytometer", "scratched", "docked", "FT-IR" where the Results say "flow cytometry",
  // "scratch assay", "docking score", "FTIR" - G.P-16269, 15 Dec 2026)
  ['immunohistochemistry', /\bimmunohistochem|\bihc\b/], ['flow cytometry', /\bflow cytomet/], ['MTT assay', /\bmtt\b/], ['DPPH assay', /\bdpph\b/], ['ABTS assay', /\babts\b/], ['FRAP assay', /\bfrap\b/],
  ['molecular docking', /\bdock(?:ing|ed)\b|\bautodock/], ['molecular dynamics', /\bmolecular dynamics\b/], ['FTIR', /\bft[- ]?ir\b|\bfourier[- ]transform infrared/], ['XRD', /\bxrd\b|\bx[- ]ray diffraction/],
  ['DSC', /\bdsc\b|\bdifferential scanning calorimetry/], ['scanning electron microscopy', /\bscanning electron microscop/], ['transmission electron microscopy', /\btransmission electron microscop/], ['zeta potential', /\bzeta potential/],
  ['particle size', /\bparticle size\b/], ['dissolution test', /\bdissolution\b/], ['MIC', /\bminimum inhibitory concentration|\bmic\b/], ['disc diffusion', /\b(?:disc|disk|agar well) diffusion/],
  ['spectrophotometry', /\bspectrophotomet/], ['NMR', /\bnmr\b|\bnuclear magnetic resonance/], ['qualitative phytochemical screening', /\bphytochemical screening\b/], ['acute toxicity test', /\bacute (?:oral )?toxicity\b/],
  ['oral glucose tolerance test', /\boral glucose tolerance|\bogtt\b/], ['network pharmacology', /\bnetwork pharmacology\b/], ['wound healing (scratch) assay', /\bwound[- ]healing\b|\bscratch(?:ed|es|ing)?\b/], ['apoptosis assay', /\bapoptosis (?:assay|analysis|rate)|\bannexin\b|\btunel\b/]
];
const termRe = name => [...DESIGN_TERMS, ...TECHNIQUES].find(([n]) => n === name)?.[1] || /$^/;
/** The names of the designs / techniques of a list that a text mentions */
const termsIn = (text, list) => { const t = String(text || '').toLowerCase(); return list.filter(([, re]) => re.test(t)).map(([n]) => n); };

// ------------------------------------------------------------------ the integrity modules without a report

/**
 * The data integrity modules worked out from the manuscript when the picked Full Screening Report does not hold them
 * (or no report matched): free and local only - no similarity service, no paid AI, no reference registries.
 * -> { pm, language, review, m1 } promises, each null when the report has it or it could not be worked out
 */
function ownModules({ text, body, title, filename, buffer, refs, screening: r }) {
  const safe = (what, f) => Promise.resolve().then(f).catch(e => { console.warn(`[galley] ${what} not worked out: ${String(e.message).slice(0, 160)}`); return null; });
  const pm = r?.papermill?.risk ? Promise.resolve(null) : safe('Module 4', async () => {
    const PM = require('../papermill');
    const signals = (await PM.textSignals(text, body, [], { title })).filter(s => s.code !== 'published-pjps');
    return { signals, risk: PM.riskLevel(signals) };
  });
  const language = r?.language?.summary && !r.language.error ? Promise.resolve(null)
    : safe('PJPS Scribe', () => require('../language/screen').screenLanguage(text, { save: false }).then(x => (x && !x.error ? x : null)));
  const review = r?.reviewSheet && !r.reviewSheet.error ? Promise.resolve(null)
    : safe('Preliminary Review Sheet', async () => RS.summaryOf(await RS.analyse(text, { filename, buffer, pjpsTitles: await RS.pjpsTitles().catch(() => []) })));
  // Module 1 from the portal's own databases (the registries that verify each reference are the Full Screening's)
  const m1 = r?.references?.summary || !refs.length ? Promise.resolve(null) : safe('Module 1', async () => {
    const D = require('../datasets');
    const cleanDoi = d => String(d || '').toLowerCase().replace(/^https?:\/\/(?:dx\.)?doi\.org\//, '').replace(/[.,;]+$/, '');
    const byDoi = await D.retractionsFor(refs.map(x => cleanDoi(x.doi))).catch(() => new Map());
    const byTitle = await D.retractionsByTitle(refs.map(x => x.title)).catch(() => new Map());
    const tkey = t => String(t || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
    const retracted = refs.filter(x => byDoi.get(cleanDoi(x.doi)) || byTitle.get(tkey(x.title))).map(x => `[${x.index}] retracted: ${clip(x.title || x.raw, 120)}`);
    const journals = uniq(refs.map(x => x.journal).filter(j => j && j.length > 3)).slice(0, 60);
    const predatory = [];
    for (const j of journals) {
      const hits = await D.predatoryMatches({ journal: j }).catch(() => []);
      if (hits.length) predatory.push(`${j}: ${hits.some(h => h.kind === 'hijacked') ? 'hijacked journal clone' : 'predatory journal list'} (${refs.filter(x => x.journal === j).map(x => `[${x.index}]`).join(', ')})`);
    }
    const dups = require('../checks/indicators').duplicates(refs.map(x => ({ index: x.index, parsed: x }))).map(g => `References ${g.indexes.map(i => `[${i}]`).join(', ')} are the same work (${g.by})`);
    const now = new Date().getFullYear();
    const old = refs.filter(x => x.year && now - x.year > 5);
    const pjps = refs.filter(x => /pak(?:istan)?\.?\s*j(?:ournal)?\.?\s*(?:of\s*)?pharm(?:aceutical)?\.?\s*sci/i.test(`${x.journal} ${x.raw}`));
    return { retracted, predatory, dups, old: old.length, pjps: pjps.length, total: refs.length };
  });
  return { pm, language, review, m1 };
}

/**
 * Whole figures used twice in the manuscript: pictures of different figures with the same pixels, as they are or
 * mirrored (a 17x16 difference hash of each thumbnail; 12 of 256 bits or fewer apart). -> { checked, pairs: [text] }
 */
async function repeatedPictures(figs) {
  let sharp = null;
  try { sharp = require('sharp'); } catch (e) { return { checked: 0, pairs: [] }; }
  const pics = figs.filter(f => f.n != null).flatMap(f => f.pics.filter(p => p.thumb && p.format !== 'Word chart').map(p => ({ n: f.n, name: p.name, thumb: p.thumb })));
  // (16x16: charts drawn in one style but with other values stay apart; a figure re-used is within a few bits)
  const hash = async (buf, flop) => {
    const px = await sharp(buf, { failOn: 'none' }).greyscale().flop(!!flop).resize(17, 16, { fit: 'fill' }).raw().toBuffer();
    const bits = [];
    for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) bits.push(px[y * 17 + x] > px[y * 17 + x + 1] ? 1 : 0);
    return bits;
  };
  const dist = (a, b) => a.reduce((s, v, i) => s + (v !== b[i]), 0);
  for (const p of pics) { try { p.h = await hash(p.thumb); p.m = await hash(p.thumb, true); } catch (e) { p.h = null; } }
  const ok = pics.filter(p => p.h && p.h.some(Boolean) && !p.h.every(Boolean));
  const pairs = [];
  for (let i = 0; i < ok.length; i++) for (let j = i + 1; j < ok.length; j++) {
    const a = ok[i], b = ok[j];
    if (a.n === b.n) continue;
    const same = dist(a.h, b.h) <= 12, mirrored = !same && dist(a.m, b.h) <= 12;
    if (same || mirrored) pairs.push(`Fig. ${a.n} (${a.name}) and Fig. ${b.n} (${b.name}): the same picture${mirrored ? ', mirrored' : ''}`);
  }
  return { checked: ok.length, pairs };
}

// ------------------------------------------------------------------ the analysis

/**
 * text: the manuscript's text; buffer / filename: the file (formatting, tables, figures); figures: [{ name, buffer }]
 * (figure files); checklists: [{ name, text }] (the reporting checklist sent with it); screening: a Full Screening
 * result (or null); scores: { ai, si, single } typed by the editor (percent); paperList: the authors as on the Paper
 * List. -> the checklist { msNo, title, items: { key: answer }, summary, ... }
 */
async function analyse(text, { filename = '', buffer = null, figures = [], checklists = [], supplements = [], screening = null, imageCheck = null, scores = {}, paperList = '', manuscriptNo = '', version = '' } = {}) {
  text = String(text || '').replace(/\r\n?/g, '\n');
  const sec = P.findReferenceSection(text);
  const body = sec.found ? sec.body : text;
  const refsText = sec.found ? sec.references || '' : '';
  const meta = P.extractManuscriptMeta(body);
  const S = sectionsOf(body);
  const abstract = RS.abstractOf(body, S.heads, meta);
  const intro = S.part('introduction');
  const methods = S.part('methods');
  const resultsHead = S.at('results');
  const results = S.part('results');
  // the Discussion ends at the declarations (Acknowledgments, Funding, ... are not section headings of their own)
  const declStart = /\n\s*(?:acknowledge?ments?|authors?['’]?\s*contributions?|funding|conflicts? of interests?|competing interests?|data availability|ethic(?:al|s) (?:approval|statement)|declarations?)\b[^\n]{0,40}\n/i;
  const cutDecl = t => { const m = t.match(declStart); return m ? t.slice(0, m.index) : t; };
  const discussion = cutDecl(S.part('discussion') || (resultsHead && /discussion/i.test(resultsHead.heading) ? results : ''));
  const conclusion = S.part('conclusion');
  const title = clip(meta.title || filename.replace(/\.[^.]+$/, ''), 400);
  const lines = body.split('\n');
  // docx: a Word file with its formatting (italics); word: that or an old Word file (.doc), for its tables, text boxes
  // and notes
  const docx = await readDocx(buffer, filename);
  const word = docx || await readDoc(buffer);
  const tables = word?.tables || [];
  // a part of the text without the tables' cells and captions (the Word file's text holds them where they stand; an old
  // Word file's rows are "cell⇥cell⇥" lines)
  const cellLines = new Set(tables.flatMap(t => t.rows.flat()).map(c => c.replace(/\s+/g, ' ').trim()).filter(Boolean));
  const withoutTables = t => String(t || '').split('\n').filter(l => !cellLines.has(l.replace(/\s+/g, ' ').trim()) && !/^\s*table\s*S?\d+\s*[.:]/i.test(l) && !(!docx && word && /\t[  ]*$/.test(l))).join('\n');
  // the main text: from the Introduction (or the end of the abstract) to the references, without the captions
  const mainStart = S.at('introduction')?.start ?? (S.at('keywords')?.start ?? S.at('abstract')?.start ?? 0);
  const main = body.slice(mainStart);
  const items = {};
  // the slow parts start at once and run while the rules work: the AI reading and the journal-abbreviation lookup
  const aiP = aiJudge({ title, abstract, intro, discussion: discussion + (conclusion ? `\n${conclusion}` : '') });
  // the cross-section readings (Abstract vs Methods and Results, Results vs Methods, Discussion, Conclusion) and the
  // species names, side by side with the rules
  const resultsText = withoutTables(results || '');
  const discText = withoutTables(discussion);
  const abstractAiP = abstract && (methods || resultsText) ? aiAbstract({ abstract, methods, results: resultsText, legends: [...tables.map(t => t.rows.map(r => r.join(' | ')).join('\n')), ...lines.filter(l => /^\s*(?:Fig(?:ure)?s?\.?|Table)\s*S?\d+/i.test(l))].join('\n').slice(0, 6000) }) : Promise.resolve(null);
  const sectionsAiP = resultsText || discText ? aiSections({ intro, methods, results: resultsText, discussion: discText, conclusion: withoutTables(conclusion), abstract }) : Promise.resolve(null);
  const namesP = docx ? aiNames({ title, abstract, methods, results: resultsText }) : Promise.resolve(null);
  // the figures of the Word file and their reading by the vision model, started now: it runs beside the text readings
  const caps = figureCaptions([...lines, ...(word?.paras || []).map(p => p.text)]);
  // the Word file's pictures matched to their captions, for the editor to review (with thumbnails)
  const figs = await figuresOf(docx, caps, { readable: true }).catch(() => []);
  // the pictures read by the vision model (panel letters, axis titles, printed values) while the rules go on
  const figSaid = new Map([...quotesOf(withoutTables(results || main), 'fig')].map(([n, q]) => [n, q.sentences]));
  const figReadP = readFigures(figs, { sentences: figSaid }).catch(e => { console.warn(`[galley] figure reading failed: ${e.message.slice(0, 160)}`); for (const f of figs) for (const p of f.pics) delete p.full; return 0; });
  // the closest published papers (the slowest part: OpenAlex, Europe PMC and PubMed), read for the novelty point
  const closestP = closestPapers({ ...meta, title: meta.title || title, abstract });
  const refs = refsText ? P.splitReferences(refsText).entries.filter(P.looksLikeReference).map((e, i) => P.parseReferenceEntry(e, i + 1)) : [];
  const C = require('../checks/compliance');
  const nlmP = refs.length ? C.nlmForRefs(refs, []).catch(() => []) : Promise.resolve([]);
  // the data integrity modules the picked report does not hold (or all of them, with no report) are worked out here from
  // the manuscript, free and local: Module 4's text signals, PJPS Scribe's rules (no AI), the Preliminary Review Sheet,
  // Module 1's own-database checks (retractions, predatory journals, duplicates, ages)
  const own = ownModules({ text, body, title, filename, buffer, refs, screening });
  const ai = await aiP;
  // the AI's findings that really quote the manuscript: "Abstract: “…” – Results: “…” – problem" (an issue quoting
  // nothing found in the text is dropped: a model may paraphrase or invent)
  const shown = (issues, sides) => (issues || []).map(x => {
    const qs = sides.map(([k, label, where, min]) => [label, quoted(x[k], where, min || 15)]).filter(([, q]) => q);
    return qs.length ? { text: `${qs.map(([label, q]) => `${label}: “${clip(q, 200)}”`).join(' – ')} – ${clip(x.problem, 220)}`, major: x.severity !== 'minor' } : null;
  }).filter(Boolean);
  const abstractAi = await abstractAiP;
  /**
   * An AI comparison point: same (true / false / undefined), its verified issues (the rules' findings are major), what it
   * compares. A major issue makes it No; minor ones (emphasis, outlook, a detail in one place) are listed under a Yes
   * for the editor (published PJPS articles drew such points on almost every comparison, 12 Dec 2026)
   */
  const aiPoint = (same, issues, yesText, noText, extra = []) => {
    const all = issues.map(i => (typeof i === 'string' ? { text: i, major: true } : i));
    const major = all.filter(i => i.major).map(i => i.text), minor = all.filter(i => !i.major).map(i => `Minor (for the editor): ${i.text}`);
    if (major.length) return ans('no', `${major.length} ${noText} (read by AI)`, [...major, ...minor, ...extra], 'ai');
    if (same === true || minor.length) return ans('yes', `${yesText}${minor.length ? `; ${minor.length} minor point(s) for the editor` : ''} (read by AI)`, [...minor, ...extra], 'ai');
    return ans(null, `The AI found ${noText} but could not quote them from the text: the editor compares`, extra, 'ai');
  };

  // ---- Title page
  // a heading on the title page is not an author ("Key Highlights"); "Prof. Dr. Kashif Ali" is "Kashif Ali" again
  meta.authors = (meta.authors || []).map(a => ({ ...a, name: a.name.replace(/^(?:(?:dr|prof|professor)\.?\s+)+/i, '') }))
    .filter((a, k, all) => !/\b(?:highlights?|graphical|abstract|keywords?|summary|running|orcid|contributing|corresponding)\b/i.test(a.name) && all.findIndex(b => b.name.toLowerCase() === a.name.toLowerCase()) === k);
  {
    const missing = [];
    if (!meta.title) missing.push('title');
    if (!meta.authors?.length) missing.push("authors' names");
    if (!meta.affiliations?.length) missing.push('affiliations');
    // the corresponding author's address repeats part of an affiliation ("University of Karachi"): not one of its own
    meta.affiliations = (meta.affiliations || []).filter((a, k, all) => !all.some((b, j) => j !== k && b.length > a.length && b.includes(a.replace(/[.,;\s]+$/, ''))));
    const incomplete = meta.affiliations.filter(a => !COUNTRIES.test(a) && a.split(',').length < 3);
    const det = [];
    if (meta.authors?.length) det.push(`${meta.authors.length} author(s): ${listOf(meta.authors.map(a => a.name), 12)}`);
    if (meta.affiliations?.length) det.push(...meta.affiliations.slice(0, 8).map(a => `Affiliation: ${a}`));
    if (incomplete.length) det.push(...incomplete.map(a => `Affiliation without city / country: ${a}`));
    items['title-complete'] = ans(missing.length ? 'no' : incomplete.length ? 'no' : 'yes',
      missing.length ? `Not found on the title page: ${missing.join(', ')}` : incomplete.length ? `${incomplete.length} affiliation(s) without the city and country` : `Title, ${meta.authors.length} author(s) and ${meta.affiliations.length} affiliation(s) found; check the spelling against the submission system`, det);
  }
  {
    // the corresponding author's address may be a title-page footnote, which the Word file places after the Introduction's
    // first paragraph or in its footnotes (checklists 4 and 5, 2 Dec 2026: "No e-mail address" for an address that was there)
    const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g;
    const where = [body.slice(0, Math.min(body.length, (S.at('introduction')?.start || 6000) + 500)), ...(word?.notes || [])].join('\n');
    const elsewhere = [...body.matchAll(/[^\n]{0,160}\bcorrespond\w*[^\n]{0,200}/gi)].map(m => m[0]).filter(l => l.includes('@')).join('\n');
    const all = `${where}\n${elsewhere}`;
    const emails = uniq(all.match(EMAIL) || []);
    // the corresponding author: the address after a "Corresponding author" / "Correspondence" label (or one marked "*")
    const corrMails = uniq([...all.matchAll(/(?:correspond\w*|\*)[^\n@]{0,80}?([A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,})/gi)].map(m => m[1]));
    // a "Corresponding author" label, or the corresponding author marked "*" on the author line
    const corr = /correspond/i.test(all) || (emails.length > 0 && /[A-Za-z][\d,\s]*\*/.test(body.slice(0, 1500)));
    const bad = (all.match(/\S+@\S+/g) || []).map(x => x.replace(/^[(<[“"']+|[.,;:)>\]”"']+$/g, '')).filter(x => !/^[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}$/.test(x) && !/^https?:/i.test(x));
    const shown = corrMails.length ? corrMails : emails;
    items.email = ans(emails.length && !bad.length ? (corr ? 'yes' : 'no') : 'no',
      emails.length ? `${corr ? 'Corresponding author' : 'No “Corresponding author” label;'} e-mail: ${shown.slice(0, 3).join(', ')}` : 'No e-mail address on the title page or in its footnotes', bad.map(b => `Not a valid e-mail address: ${b}`));
  }
  {
    // matched by meaning, not by the same word (20 Dec 2026): "efficacy" is covered by "effective", "individually" by
    // "alone", "pain" by "analgesic", "management" by "treatment"; a species, population or design the abstract does not
    // name still fails (galley/concepts.js)
    const cov = require('./concepts').titleCoverage(title, abstract);
    const critical = cov.missing.filter(w => CRITICAL_TITLE.test(w));
    const ok = cov.ratio >= 0.6 && !critical.length;
    const synonyms = cov.covered.filter(c => c.by !== c.word && !c.by.startsWith(c.word.slice(0, 5)) && !c.word.startsWith(c.by.slice(0, 5)));
    const shown = [`Title concepts covered by the abstract: ${cov.covered.length} of ${cov.terms.length} (synonyms and other forms of a word count)`,
      ...(synonyms.length ? [`Covered in other words: ${synonyms.slice(0, 8).map(c => `${c.word} → “${c.by}”`).join(', ')}`] : []),
      ...(cov.missing.length ? [`Not covered by the abstract: ${cov.missing.join(', ')}`] : [])];
    // every title concept in the abstract: aligned, whatever the AI reader thought of the wording
    if (ai && !ai.titleMatchesAbstract && cov.ratio === 1 && cov.terms.length >= 4) items['title-abstract'] = ans('yes', `The abstract covers every concept of the title (${cov.terms.length}), in the same or other words`, shown);
    else if (ai) items['title-abstract'] = ans(ai.titleMatchesAbstract ? 'yes' : 'no', `${ai.titleReason} (read by AI)`, shown, 'ai');
    else items['title-abstract'] = ans(!abstract ? 'no' : ok ? 'yes' : 'no', !abstract ? 'No abstract was found'
      : ok ? `The abstract covers the title's subject: ${cov.covered.length} of ${cov.terms.length} title concepts are in it (in the same or other words)`
        : critical.length ? `The title names ${critical.join(', ')}, which the abstract does not` : `Only ${cov.covered.length} of ${cov.terms.length} title concepts are in the abstract; not covered: ${cov.missing.join(', ')}`, abstract ? shown : []);
  }

  // ---- Abstract
  const type0 = RS.articleType(title, abstract, body);
  const humanType = !!RS.TYPES.find(t => t.key === type0.key)?.human;
  // a narrative review: a review that is not systematic or scoping (its abstract need not be structured)
  const narrative = !['systematic-review', 'scoping-review'].includes(type0.key) && /\breview\b/i.test(title) && !/\b(?:systematic|scoping|meta-?analys[ie]s|umbrella)\b/i.test(`${title} ${abstract.slice(0, 600)}`);
  {
    const parts = RS.ABSTRACT_PARTS.filter(([, re]) => re.test(abstract)).map(([n]) => n);
    const missing = RS.ABSTRACT_PARTS.map(([n]) => n).filter(n => !parts.includes(n));
    items['abs-headings'] = narrative && missing.length ? ans('na', `Narrative review: structured subheadings are not required${parts.length ? ` (found: ${parts.join(', ')})` : ''}`)
      : ans(!abstract ? 'no' : missing.length ? 'no' : 'yes', !abstract ? 'No abstract was found' : missing.length ? `Missing: ${missing.join(', ')} (found: ${parts.join(', ') || 'none'})` : 'Background, Objectives, Methods, Results and Conclusion found');
    const n = words(abstract.replace(/^(?:background|objectives?|aims?|methods?|results?|conclusions?)\s*[:.]/gim, ''));
    items['abs-words'] = ans(!abstract ? 'no' : n <= 300 ? 'yes' : 'no', abstract ? `${n} words (at most 300)` : 'No abstract was found');
  }
  {
    // the data of the abstract's Results part against the main Results (its text, tables and figure legends): the values
    // (means, percentages, fold-changes, CIs, p-values) with their units and precision, and the sample sizes, group
    // counts, doses and timeframes (stated in the Methods too). An abstract without a "Results:" part: its numbers after
    // the methods (an unstructured abstract states the results without a heading). An abstract giving n, doses and days
    // but no decimals was answered N/A (18 Dec 2026)
    const rm = abstract.match(/\b(?:results?|findings)\s*[:.]\s*([\s\S]*?)(?=\b(?:conclusions?|interpretation)\s*[:.]|$)/i) || abstract.match(/(?:^|\n)\s*(?:results?|findings)\s*\n([\s\S]*?)(?=\n\s*conclusions?\b|$)/i);
    const structured = !!rm;
    const absRes = rm ? rm[1] : abstract.replace(/\b(?:conclusions?|interpretation)\s*[:.][\s\S]*$/i, '');
    const tableText = tables.map(t => t.rows.flat().join(' ')).join(' ');
    const capText = lines.filter(l => /^\s*(?:Fig(?:ure)?s?\.?|Table)\s*S?\d+/i.test(l)).join('\n');
    // number words as digits ("four groups", "six rats per group")
    const NUMW = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, fifteen: 15, twenty: 20, thirty: 30, sixty: 60, ninety: 90 };
    const digits = t => String(t || '').replace(/\b(one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fifteen|twenty|thirty|sixty|ninety)\b/gi, w => String(NUMW[w.toLowerCase()]));
    const where = digits(`${results} ${discussion} ${conclusion} ${tableText} ${capText}${structured ? '' : ` ${methods}`}`);
    const whereAll = digits(`${where} ${methods}`);
    const UNIT = '%|-?fold|mg\\/kg(?:\\/day)?|g\\/kg(?:\\/day)?|mL\\/kg(?:\\/day)?|[µμ]g\\/mL|mg\\/mL|mg\\/dL|mg\\/L|g\\/L|mmol\\/L|[µμ]mol\\/L|nmol\\/L|[µμ]M|nM|mM|ng\\/mL|pg\\/mL|U\\/L|IU(?:\\/(?:day|kg|L|mL))?|mg|[µμ]g|ng|kg|g|mL|[µμ]L|L|°C|days?|weeks?|months?|years?|hours?|h|min(?:utes)?|patients|participants|subjects|rats|mice|rabbits|animals|cases|samples|isolates|strains|women|men|children|groups?|arms?|cohorts?';
    const TIMEORCOUNT = /^(?:days?|weeks?|months?|years?|hours?|h|min(?:utes)?|patients|participants|subjects|rats|mice|rabbits|animals|cases|samples|isolates|strains|women|men|children|groups?|arms?|cohorts?|mg\/kg(?:\/day)?|g\/kg(?:\/day)?|mL\/kg(?:\/day)?|IU.*)$/i;
    const norm = u => String(u || '').toLowerCase().replace(/μ/g, 'µ').replace(/^-/, '').replace(/s$/, '').replace(/^(?:hour|h)$/, 'h').replace(/^minute$/, 'min');
    const occurrences = (text, re) => [...text.matchAll(re)];
    const valRe = new RegExp(`(?<![\\w.,−/-])(\\d+(?:\\.\\d+)?)\\s*(${UNIT})?(?![\\w/])`, 'g');
    const absD = digits(absRes);
    const data = [];
    for (const m of absD.matchAll(valRe)) {
      const x = m[1], u = m[2] || '';
      const before = absD.slice(Math.max(0, m.index - 8), m.index);
      const isN = /\bn\s*=\s*$/i.test(before);
      const isP = /\bp\s*[=<>≤≥]\s*$/i.test(before);
      if (/^0\.0[15]$|^0\.001$/.test(x) && isP) continue; // the significance threshold, not a result
      if (!x.includes('.') && !u && !isN) continue; // a bare integer (a year, a list number) is not data
      if (/^(?:19|20)\d\d$/.test(x) && !u) continue;
      if (data.some(d => d.x === x && norm(d.u) === norm(u))) continue;
      data.push({ x, u, isN, isP, at: m.index, kind: isN || (u && TIMEORCOUNT.test(u)) ? 'design' : 'value' });
    }
    const missing = [], units = [], minor = [];
    const sayOf = d => `${d.isN ? 'n = ' : ''}${d.x}${d.u ? `${/^%|^-?fold/.test(d.u) ? '' : ' '}${d.u}` : ''}`;
    for (const d of data) {
      const base = d.kind === 'design' ? whereAll : where;
      const ctx = `“${around(absRes, Math.max(0, absD.indexOf(d.x, Math.max(0, d.at - 5))), d.x.length, 120)}”`;
      if (d.isN) {
        // n = 6: "n = 6", "6 rats per group", "6 in each group" in the Methods, Results or legends
        const ok = new RegExp(`\\bn\\s*=\\s*${escRe(d.x)}\\b|(?<![\\w.])${escRe(d.x)}\\s+(?:[\\w-]+\\s+){0,3}(?:per|in each|each)\\b|(?<![\\w.])${escRe(d.x)}\\s+(?:patients|participants|subjects|rats|mice|rabbits|animals)\\b`, 'i').test(base);
        if (!ok) missing.push(`Not found in the Methods, Results or legends: n = ${d.x} – ${ctx}`);
        continue;
      }
      if (d.kind === 'design') {
        // a dose, a time or a count with its unit: the same number with the same unit ("60 days", "2 g/kg/day", "4 groups")
        const occ = occurrences(base, new RegExp(`(?<![\\w.,−/-])${escRe(d.x)}\\s*(${UNIT})?(?![\\w/])`, 'g')).map(m => norm(m[1]));
        const same = occ.some(u => u === norm(d.u) || (norm(d.u).startsWith(u) && u.length >= 4) || (u.startsWith(norm(d.u)) && norm(d.u).length >= 4));
        if (!same) (occ.some(Boolean) ? units : missing).push(occ.some(Boolean) ? `${sayOf(d)} in the abstract, but ${d.x} is given as ${uniq(occ.filter(Boolean)).map(u => `${d.x} ${u}`).join(', ')} in the Methods / Results – ${ctx}` : `Not found in the Methods, Results or legends: ${sayOf(d)} – ${ctx}`);
        continue;
      }
      // a result value: the same number (or the same rounded), and the same unit where both give one
      const nums = numbersIn(base);
      if (!hasNumber(d.x, nums)) { missing.push(`Not found in the Results: ${sayOf(d)} – ${ctx}`); continue; }
      if (!nums.includes(d.x.replace(/%$/, ''))) {
        const dd = (d.x.split('.')[1] || '').length;
        const near = nums.find(n => n !== d.x && hasNumber(d.x, [n]));
        if (near) minor.push(`Minor (for the editor): ${d.x} in the abstract, ${near} in the Results (rounded to ${dd} decimal place(s)) – ${ctx}`);
      }
      if (d.u && !/^%$/.test(d.u)) {
        const occ = occurrences(base, new RegExp(`(?<![\\w.,−/-])${escRe(d.x)}\\s*(${UNIT})?(?![\\w/])`, 'g')).map(m => norm(m[1]));
        if (occ.length && occ.every(Boolean) && !occ.includes(norm(d.u))) units.push(`${sayOf(d)} in the abstract, but ${uniq(occ).map(u => `${d.x} ${u}`).join(', ')} in the Results – ${ctx}`);
      }
    }
    const part = structured ? 'the abstract’s Results' : 'the abstract';
    const kinds = [data.some(d => d.kind === 'value') && `${data.filter(d => d.kind === 'value').length} value(s)`, data.some(d => d.isN) && 'sample size(s)', data.some(d => d.kind === 'design' && !d.isN) && 'doses, timeframes and group counts'].filter(Boolean);
    const compared = data.length ? [`Compared: ${listOf(data.map(sayOf), 15)}`] : [];
    const bad = missing.length + units.length;
    items['abs-numbers'] = !abstract.trim() ? ans('no', 'No abstract was found')
      : !`${results || ''}${discussion || ''}`.trim() ? (narrative ? ans('na', 'Narrative review: no separate Results section to compare with the abstract') : ans('no', 'No Results section was found to compare with the abstract'))
        : !data.length ? ans('yes', `${structured ? 'The abstract’s Results state' : 'The abstract states'} its findings in words, without values, sample sizes or doses: nothing in it can differ from the Results’ data (its statements are compared in the next point)`)
          : ans(bad ? 'no' : 'yes', bad ? `${bad} of ${data.length} data point(s) of ${part} not matching the main Results${units.length ? ` (${units.length} with another unit)` : ''}` : `All ${data.length} data point(s) of ${part} (${kinds.join(', ')}) match the main Results, tables and legends${minor.length ? `; ${minor.length} rounded differently` : ''}`,
            [...missing, ...units, ...minor, ...compared]);
  }
  {
    // the Abstract's Results statements against the main Results (direction, significance, groups, doses, time points)
    const absRes = (abstract.match(/\b(?:results?|findings)\s*[:.]\s*([\s\S]*?)(?=\b(?:conclusions?|interpretation)\s*[:.]|$)/i) || [])[1] || '';
    // the rules (no AI, or an AI finding it could not quote): each statement of the abstract's Results set against the
    // Results sentence sharing most of its words - the opposite direction (increased / decreased) or significance
    // (significant / not significant) is a mismatch, a statement whose words are nowhere in the Results is not reported
    const ruleAbsText = () => {
      const SW = new Set('with that this these those were was have has been from into than then there their which while also both each between among after before during versus compared group groups study results result showed shown found observed significantly significant'.split(' '));
      const cw = s => uniq((s.toLowerCase().match(/[a-zα-ω][a-zα-ω0-9-]{3,}/g) || []).filter(w => !SW.has(w)).map(w => w.slice(0, 6)));
      const UP = /\b(?:increas\w*|higher|elevat\w*|enhanc\w*|rais\w*|up-?regulat\w*|improv\w*|greater|more|stimulat\w*|promot\w*)\b/i;
      const DOWN = /\b(?:decreas\w*|lower|reduc\w*|diminish\w*|declin\w*|down-?regulat\w*|suppress\w*|inhibit\w*|attenuat\w*|less|fewer|impair\w*)\b/i;
      const NOSIG = /\b(?:no|not|non-?)\s*(?:statistically\s+)?significant\w*|\bdid not (?:differ|change|affect)\w*|\bno (?:\w+\s){0,2}difference/i;
      const SIG = /\bsignificant\w*/i;
      // what is significant: an association ("associated with PD-L1") is not a difference between groups ("no significant differences in expression")
      const rel = t => (/\b(?:associat|correlat|relat|link)\w*/i.test(t) ? 'assoc' : /\b(?:differ|chang|increas|decreas|higher|lower|reduc|elevat|improv|effect)\w*/i.test(t) ? 'diff' : '');
      const resS = sentencesOf(resultsText).filter(s => cw(s).length >= 3);
      const mine = sentencesOf(absRes || abstract.replace(/^[\s\S]*?\b(?:methods?)\s*[:.][\s\S]*?(?<=[.!?])\s+/i, '').replace(/\b(?:conclusions?|interpretation)\s*[:.][\s\S]*$/i, '')).filter(s => cw(s).length >= 4);
      const issues = [], minor = [];
      for (const s of mine) {
        const w = cw(s);
        let best = null, share = 0;
        for (const r of resS) { const rw = new Set(cw(r)); const k = w.filter(x => rw.has(x)).length / w.length; if (k > share) { share = k; best = r; } }
        const near = best || '';
        if (!best || share < 0.25) { minor.push(`Abstract: “${clip(s, 200)}” – its words are not in one Results sentence (worded otherwise or not reported)`); continue; }
        // (a contradiction only against a sentence about the same thing: most of the statement's words in it)
        if (share < 0.55) continue;
        const dirA = UP.test(s) && !DOWN.test(s) ? 'up' : DOWN.test(s) && !UP.test(s) ? 'down' : '', dirR = UP.test(near) && !DOWN.test(near) ? 'up' : DOWN.test(near) && !UP.test(near) ? 'down' : '';
        const sigA = NOSIG.test(s) ? 'ns' : SIG.test(s) ? 's' : '', sigR = NOSIG.test(near) ? 'ns' : SIG.test(near) ? 's' : '';
        const why = [dirA && dirR && dirA !== dirR && `the abstract says ${dirA === 'up' ? 'increased / higher' : 'decreased / lower'}, the Results ${dirR === 'up' ? 'increased / higher' : 'decreased / lower'}`,
          sigA && sigR && sigA !== sigR && rel(s) === rel(near) && `the abstract says ${sigA === 's' ? 'significant' : 'not significant'}, the Results ${sigR === 's' ? 'significant' : 'not significant'}`].filter(Boolean);
        if (why.length) issues.push(`Abstract: “${clip(s, 200)}” – Results: “${clip(best, 200)}” – ${why.join('; ')}`);
      }
      if (!mine.length) return ans('na', `No statements of results in the abstract to compare`);
      if (issues.length) return ans('no', `${issues.length} statement(s) of the abstract not matching the main Results (direction or significance)`, [...issues, ...minor.map(m => `Minor (for the editor): ${m}`)].slice(0, 15));
      return ans('yes', `The ${mine.length} statement(s) of the abstract’s ${absRes ? 'Results' : 'findings'} agree with the main Results in direction and significance${minor.length ? `; ${minor.length} worded otherwise in the Results (for the editor)` : ''}`, minor.map(m => `Minor (for the editor): ${m}`).slice(0, 10));
    };
    if (!abstract) items['abs-text'] = ans('na', 'No abstract to compare');
    else if (!resultsText.trim()) items['abs-text'] = narrative ? ans('na', 'Narrative review: no separate Results section to compare with the abstract') : ans('no', 'No Results section was found to compare with the abstract');
    else if (abstractAi?.text) {
      const issues = shown(abstractAi.text.issues, [['aQuote', 'Abstract', abstract], ['bQuote', 'Results', results]]);
      items['abs-text'] = aiPoint(abstractAi.text.same, issues, `The abstract’s ${absRes ? 'Results' : 'findings'} agree with the main Results (direction, significance, groups, doses, time points)`, 'statement(s) of the abstract not matching the main Results');
      if (items['abs-text'].value == null) items['abs-text'] = ruleAbsText();
    } else items['abs-text'] = ruleAbsText();
  }
  {
    // the litre: L, mL, μL, mg/mL, mmol/L - never a lowercase l (after a number, a slash or "per", or as "ml", "µl")
    const T = body.replace(/https?:\/\/\S+/g, ' ');
    const bad = [], seenAt = new Set();
    for (const re of [/(?<=\d\s?|\/\s?|\bper\s)(?:m|µ|μ|u|n|d)?l(?![A-Za-z0-9])/g, /(?<![A-Za-z0-9])(?:m|µ|μ|n|d)l(?![A-Za-z0-9])/g]) {
      for (const m of T.matchAll(re)) { if (!seenAt.has(m.index)) { seenAt.add(m.index); bad.push(m); } }
    }
    const good = (T.match(/(?<=\d\s?|\/\s?)(?:m|µ|μ|u|n|d)?L(?![A-Za-z0-9])/g) || []).length;
    const forms = uniq(bad.map(m => m[0]));
    items.liter = bad.length ? ans('no', `${bad.length} litre symbol(s) written with a lowercase l (${forms.join(', ')})${good ? `; ${good} written correctly with L` : ''}`, bad.sort((a, b) => a.index - b.index).slice(0, 15).map(m => `“${around(T, m.index, m[0].length, 110)}”`))
      : good ? ans('yes', `All ${good} litre symbol(s) written with a capital L (L, mL, μL)`) : ans('na', 'No volumes in litres in the text');
  }
  {
    // italics: species names (the AI's list and the names the Word file itself italicises somewhere) and Latin phrases,
    // checked letter by letter in the Word file's formatting
    const LATIN = ['in vivo', 'in vitro', 'in silico', 'in situ', 'ex vivo', 'de novo', 'in utero', 'in ovo', 'ad libitum'];
    const names = await namesP;
    if (!docx) items.italics = ans(null, word ? 'Old Word (.doc) file: italics cannot be read – save it as .docx, or the editor checks the species names and Latin phrases' : 'Italics can only be checked in a Word file: the editor checks the species names and Latin phrases', [], 'manual');
    else {
      const STOP = new Set('and the of in on for with to by from at as is are was were has had have this that these those which when where after before during between among against plus not also alone only were was extract extracts oil oils leaf leaves seed seeds root roots bark fruit fruits stem flower flowers powder juice'.split(' '));
      const LATIN_END = /(?:a|ae|e|i|ii|us|um|is|es|ensis|oides|ans|ens|ix|ax|on|or)$/;
      const cand = new Set();
      // "Genus species" (or "G. species") written in italics somewhere in the file, in a short italic run (not a sentence)
      for (const p of docx.paras) {
        for (const m of p.text.matchAll(/\b([A-Z][a-z]{2,}|[A-Z]\.)\s?([a-z]{3,})\b/g)) {
          const sp = m[2];
          if (STOP.has(sp) || !LATIN_END.test(sp)) continue;
          const ks = [...Array(m[0].length).keys()].filter(k => /[A-Za-z]/.test(m[0][k]));
          if (!ks.every(k => p.ital[m.index + k])) continue;
          // the italic run around it: at most six words
          let a = m.index, b = m.index + m[0].length;
          while (a > 0 && p.ital[a - 1]) a--;
          while (b < p.text.length && p.ital[b]) b++;
          if (words(p.text.slice(a, b)) <= 6) cand.add(m[0].replace(/\s+/g, ' '));
        }
      }
      for (const n of names?.names || []) {
        const x = String(n).replace(/\s+/g, ' ').trim();
        if (/^[A-Z][a-z]{2,}(?: [a-z]{3,}(?: [a-z]{3,})?)?$|^[A-Z]\. ?[a-z]{3,}$/.test(x) && !/aceae$/.test(x) && body.includes(x)) cand.add(x);
      }
      const terms = [...cand, ...LATIN];
      const plain = [], counts = { ok: 0, bad: 0 };
      const perTerm = new Map();
      for (const p of docx.paras) {
        for (const t of terms) {
          const re = new RegExp(`(?<![A-Za-z])${escRe(t).replace(/ /g, '\\s')}(?![A-Za-z])`, LATIN.includes(t) ? 'gi' : 'g');
          for (const m of p.text.matchAll(re)) {
            const ks = [...Array(m[0].length).keys()].filter(k => /[A-Za-z]/.test(m[0][k]));
            const ok = ks.every(k => p.ital[m.index + k]);
            const c = perTerm.get(t) || { ok: 0, bad: 0 };
            c[ok ? 'ok' : 'bad']++;
            perTerm.set(t, c);
            counts[ok ? 'ok' : 'bad']++;
            if (!ok && plain.length < 15) plain.push(`Not italic: “${clip(p.text.slice(Math.max(0, m.index - 40), m.index + m[0].length + 30), 90)}”`);
          }
        }
      }
      const badTerms = [...perTerm].filter(([, c]) => c.bad).map(([t, c]) => `${t} (${c.bad} of ${c.ok + c.bad} not italic)`);
      // gene symbols: italic for the gene, upright for its protein - shown for the editor when written both ways
      const genes = uniq((names?.genes || []).map(g => String(g).trim()).filter(g => /^[A-Za-z][A-Za-z0-9-]{1,11}$/.test(g)));
      const geneLines = [];
      for (const g of genes.slice(0, 20)) {
        let it = 0, up = 0;
        for (const p of docx.paras) for (const m of p.text.matchAll(new RegExp(`(?<![A-Za-z0-9-])${escRe(g)}(?![A-Za-z0-9-])`, 'g'))) { if ([...g].every((ch, k) => p.ital[m.index + k])) it++; else up++; }
        if (it && up) geneLines.push(`Gene ${g}: italic ${it}×, upright ${up}× – italic for the gene, upright for its protein (the editor checks)`);
      }
      const checked = counts.ok + counts.bad;
      items.italics = !checked ? ans('na', `No species names or Latin phrases (in vivo, in vitro, in silico …) in the text${names ? ' (species read by AI)' : ''}`, geneLines, names ? 'ai' : 'auto')
        : ans(counts.bad ? 'no' : 'yes', counts.bad ? `${counts.bad} of ${checked} species name(s) / Latin phrase(s) not in italics: ${listOf(badTerms, 6)}` : `All ${checked} species name(s) and Latin phrase(s) in italics (${listOf([...perTerm.keys()], 8)})`, [...plain, ...geneLines], names ? 'ai' : 'auto');
    }
  }
  {
    // p-values: lowercase and italic, in the text, the tables and the figure legends (the Word file's own formatting)
    const found = [], upper = [], plain = [];
    if (docx) {
      for (const p of docx.paras) {
        for (const m of p.text.matchAll(/(?<![A-Za-z])([pP])(?:\s*[-‐]?\s*values?)?\s*(?:[<>=≤≥]|&lt;|&gt;)/g)) {
          const i = m.index;
          found.push(i);
          const ctx = clip(p.text.slice(Math.max(0, i - 40), i + 30), 80);
          if (m[1] === 'P') upper.push(ctx);
          else if (!p.ital[i]) plain.push(ctx);
        }
      }
    } else {
      for (const m of body.matchAll(/(?<![A-Za-z])([pP])\s*(?:[<>=≤≥])/g)) { found.push(m.index); if (m[1] === 'P') upper.push(around(body, m.index, 2, 80)); }
    }
    const det = [...upper.map(c => `Capital P: “${c}”`), ...plain.map(c => `Not italic: “${c}”`)];
    items['p-values'] = !found.length ? ans('na', 'No p-values found') :
      ans(det.length ? 'no' : docx ? 'yes' : null, det.length ? `${found.length} p-value(s): ${upper.length} with a capital P, ${plain.length} not in italics` : docx ? `All ${found.length} p-value(s) are a lowercase italic p` : `${found.length} p-value(s) in lowercase; italics can only be checked in a Word file`, det);
  }
  {
    const absStart = S.at('abstract')?.start ?? 0;
    // from the abstract to the declarations (institutions named in the acknowledgments are not the text's abbreviations)
    const { never, late } = abbreviationCheck(cutDecl(body.slice(absStart)), body);
    items.abbreviations = ans(never.length || late.length ? 'no' : 'yes', never.length || late.length ? `${never.length} abbreviation(s) never spelled out, ${late.length} used before being spelled out` : 'Every abbreviation used twice or more is spelled out at its first use (well-known ones such as DNA, PCR, ANOVA excepted)', [...never.map(x => `Not spelled out: ${x}`), ...late]);
  }
  {
    // the Background states the problem before the gap or the aim: its first sentence must not be the aim or the gap
    const bg = (abstract.match(/\b(?:background|introduction|context|rationale)\s*[:.]\s*([\s\S]*?)(?=\b(?:objectives?|aims?|purpose|methods?|materials and methods)\s*[:.]|$)/i) || [])[1] || abstract.split(/(?<=[.!?])\s+(?=[A-Z])/).slice(0, 2).join(' ');
    const first = clip((String(bg).trim().match(/^[^.!?]+[.!?]?/) || [''])[0], 300);
    const aimFirst = /^(?:this|the present|the current|the aim|the objective|the purpose|our|we|here|to (?:evaluate|investigate|assess|determine|explore|compare|study|examine))\b/i.test(first) || (AIM_RE.test(first) && !/\b(?:disease|disorder|infection|cancer|burden|mortality|morbidity|prevalence|resistance|toxicity|need|challenge|problem|common|leading cause)\b/i.test(first));
    const gapFirst = GAP_RE.test(first);
    if (!abstract) items['abs-background'] = ans('no', 'No abstract was found');
    else if (ai && typeof ai.problemFirst === 'boolean') {
      const q = quoted(ai.problemSentence, abstract, 15);
      const yes = ai.problemFirst && !aimFirst;
      items['abs-background'] = ans(yes ? 'yes' : 'no', `${ai.backgroundReason || (yes ? 'The problem is stated first' : 'The Background does not state the problem first')} (read by AI)`,
        [q ? `Problem: “${clip(q, 220)}”` : 'No sentence stating the clinical / scientific problem was found', `First sentence of the Background: “${first}”`], 'ai');
    } else items['abs-background'] = ans(aimFirst || gapFirst ? 'no' : 'yes', aimFirst ? 'The Background opens with the aim, not the clinical / scientific problem' : gapFirst ? 'The Background opens with the knowledge gap, not the problem it concerns' : 'The Background opens with the problem before the gap and the aim', [`First sentence: “${first}”`]);
  }
  {
    // the design named in the abstract
    const DESIGN = /\b(?:randomi[sz]ed|double[- ]blind(?:ed)?|single[- ]blind(?:ed)?|placebo[- ]controlled|open[- ]label|(?:clinical|controlled) trial|cross[- ]sectional|cohort|case[- ]control|retrospective|prospective|observational|longitudinal|quasi[- ]experimental|in vivo|in vitro|in silico|ex vivo|experimental (?:study|design)|animal (?:study|model)|systematic review|meta[- ]analys[ie]s|scoping review|narrative review|case report|case series|questionnaire[- ]based|survey|descriptive study|comparative study|pilot study|molecular docking|network pharmacology|molecular dynamics|Box[- ]Behnken|central composite design|(?:full |fractional )?factorial design|(?:rats?|mice|rabbits?) (?:were|received|model)|in (?:rats|mice|rabbits|animals|(?:male |female )?(?:Wistar|Sprague[- ]Dawley|albino) (?:rats|mice))|(?:cell|cancer) lines? (?:were|was))\b/gi;
    const found = uniq((abstract.match(DESIGN) || []).map(x => x.toLowerCase()));
    const sent = found.length ? around(abstract, abstract.toLowerCase().indexOf(found[0]), found[0].length, 200) : '';
    const aiQ = ai?.designStated ? quoted(ai.designSentence, abstract, 15) : '';
    if (!abstract) items['abs-design'] = ans('no', 'No abstract was found');
    else if (found.length) items['abs-design'] = ans('yes', `Design named in the abstract: ${found.join(', ')}${ai?.design ? ` (AI: ${clip(ai.design, 80)})` : ''}`, [`“${sent}”`]);
    else if (ai && ai.designStated && aiQ) items['abs-design'] = ans('yes', `Design named in the abstract: ${clip(ai.design, 100)} (read by AI)`, [`“${clip(aiQ, 220)}”`], 'ai');
    else items['abs-design'] = ans('no', `The abstract does not name the study design (e.g., randomized controlled, cross-sectional, in vivo, in vitro, in silico)${ai ? ' (read by AI too)' : ''}`, [], ai ? 'ai' : 'auto');
  }

  {
    // the study groups of the abstract against the Materials and Methods, Results, tables and figure legends: their labels
    // ("Group II"), their names ("the control group", "the A+T group") and the arms listed after "randomized to 4 groups:"
    // with their doses ("ethanol + J. regia oil (2 mL/kg/day)"), in wording, spelling, abbreviation, case and order. A
    // study whose groups were listed, not labelled, was answered N/A (18 Dec 2026)
    const tableText = tables.map(t => t.rows.flat().join(' ')).join('\n');
    const capText = lines.filter(l => /^\s*(?:Fig(?:ure)?s?\.?|Table)\s*S?\d+/i.test(l)).join('\n');
    const rest = `${methods}\n${results}`;
    const elsewhere = `${rest}\n${tableText}\n${capText}`;
    const elseL = elsewhere.toLowerCase().replace(/[-‐–]/g, ' ');
    const hasWord = w => elseL.includes(w.length > 5 ? w.slice(0, -1) : w);
    const issues0 = [], minor0 = [], compared = [];
    // 1. labels: "Group II", "groups A and B"
    const labels = uniq([...abstract.matchAll(/\b(?:groups?|arms?)\s+((?:[IVX]{1,4}|[A-H]|\d{1,2})(?:\s*(?:,|and|&|–|-)\s*(?:[IVX]{1,4}|[A-H]|\d{1,2}))*)\b/g)].flatMap(m => m[1].split(/\s*(?:,|and|&|–|-)\s*/).map(x => x.trim())).filter(Boolean));
    const ROMAN = { I: 1, II: 2, III: 3, IV: 4, V: 5, VI: 6, VII: 7, VIII: 8, IX: 9, X: 10 };
    const labelled = l => new RegExp(`\\b(?:groups?|arms?)\\s+(?:(?:[IVX]{1,4}|[A-H]|\\d{1,2})\\s*(?:,|and|&|–|-)\\s*)*${escRe(l)}\\b`, 'i').test(elsewhere);
    for (const l of labels) {
      compared.push(`Group ${l}`);
      if (labelled(l)) continue;
      const other = ROMAN[l] ? String(ROMAN[l]) : (Object.entries(ROMAN).find(([, v]) => String(v) === l) || [])[0];
      issues0.push(other && labelled(other) ? `Abstract: “Group ${l}” – written “Group ${other}” in the Materials and Methods / Results: use one numbering` : `Abstract: “Group ${l}” – not named so in the Materials and Methods, Results, tables or figure legends`);
    }
    // 2. names: "the control group", "high-dose groups", "the metformin-treated group" (the naming words must stand
    // elsewhere too), and abbreviated groups ("the A+T group", "(STZ group)": the abbreviation as written)
    const GROUP_SKIP = /^(?:the|a|an|each|all|both|every|two|three|four|five|six|seven|eight|nine|ten|\d+|other|same|different|respective|study|age|treatment|experimental|these|those|its|their|our|per|of|in|into|and|or|to|vs|versus|between|with|than|was|were|five|several|separate|equal|following)$/i;
    const STOP = w => GROUP_SKIP.test(w) || /ly$/i.test(w) || /^(?:divided|allocated|assigned|randomi[sz]ed|received|receiving|compared|included|enrolled|given|placed|distributed|categori[sz]ed|classified|split)$/i.test(w);
    const nameOf = s => { const out = []; for (const w of s.trim().split(/\s+/).reverse()) { if (STOP(w.replace(/[^\w-]/g, '')) || out.length === 2) break; out.unshift(w.replace(/[^\w-]/g, '')); } return out.join(' '); };
    const named = uniq([...abstract.matchAll(/((?:[A-Za-zα-ω0-9][\w-]*\s+){1,3})(?:groups?|arms?|cohorts?)\b/g)].map(m => nameOf(m[1])).filter(n => n.length >= 4 && !/^[A-Z0-9+\-]+$/.test(n)));
    for (const n of named) {
      compared.push(`${n} group`);
      if (!n.toLowerCase().replace(/[-‐–]/g, ' ').split(/\s+/).every(hasWord)) issues0.push(`Abstract: “${around(abstract, abstract.toLowerCase().indexOf(n.toLowerCase()), n.length, 120)}” – the “${n}” group is not named so in the Materials and Methods, Results, tables or figure legends`);
    }
    const abbrs = uniq([...abstract.matchAll(/(?<![\w+-])([A-Z][A-Za-z0-9]*(?:\s*[+/]\s*[A-Z][A-Za-z0-9]*)*)\s+(?:groups?|arms?)\b/g)].map(m => m[1]).filter(a => /[A-Z].*[A-Z+]|^[A-Z]{2,}/.test(a) && !/^(?:Group|Groups|The|All|Each|Both)$/.test(a)));
    for (const a of abbrs) {
      compared.push(`${a} group`);
      const re = new RegExp(`(?<![\\w+])${escRe(a).replace(/\\\+/g, '\\s*\\+\\s*')}(?![\\w+])`);
      if (re.test(elsewhere)) continue;
      if (new RegExp(`(?<![\\w+])${escRe(a).replace(/\\\+/g, '\\s*\\+\\s*')}(?![\\w+])`, 'i').test(elsewhere)) minor0.push(`Abstract: “${a} group” – written in another case in the Materials and Methods / Results`);
      else issues0.push(`Abstract: “${a} group” – the abbreviation “${a}” is not used for a group in the Materials and Methods, Results, tables or figure legends`);
    }
    // 3. the arms listed after "randomized / divided into 4 groups:" with their doses, and their order in the Methods
    const LIST = /\b(?:randomi[sz]ed|divided|allocated|assigned|distributed|grouped|categori[sz]ed|split|stratified|enrolled)\s+(?:equally\s+|randomly\s+)?(?:in)?to\s+(?:the\s+following\s+)?(?:\d+|two|three|four|five|six|seven|eight)\s+(?:[\w-]+\s+){0,2}(?:groups?|arms?|cohorts?)\b[^:;]{0,60}?[:;]\s*([\s\S]+?)(?:\.\s+(?=[A-Z][a-z])|\.\s*$|$)/i;
    const splitTop = s => { const out = []; let d = 0, cur = ''; for (const ch of s) { if (ch === '(' || ch === '[') d++; if (ch === ')' || ch === ']') d--; if (ch === ',' && !d) { out.push(cur); cur = ''; } else cur += ch; } out.push(cur); return out.flatMap(x => (/\(/.test(x) ? [x] : x.split(/\s+and\s+(?=[a-zA-Z])/))).map(x => x.replace(/^\s*(?:and|or)\s+/i, '').replace(/^\s*(?:\(?[ivx]+\)|\(?[a-h]\)|\d+\))\s*/i, '').trim()).filter(Boolean); };
    const lm = abstract.match(LIST);
    const arms = lm ? splitTop(lm[1]).filter(x => !/^(?:all|each|both|which|respectively|for|with|that|then|who|where)\b/i.test(x) && words(x) <= 10) : [];
    const ARM_SKIP = /^(?:the|and|with|plus|group|groups|treated|treatment|received|receiving|alone|only|per|day|daily)$/i;
    const armWords = arms.map(a => (a.replace(/\([^)]*\)/g, ' ').toLowerCase().match(/[a-zα-ω][a-zα-ω-]{2,}/g) || []).filter(w => !ARM_SKIP.test(w)));
    const DOSE = /(\d+(?:\.\d+)?)\s*(mg\/kg(?:\/day|\/d)?|g\/kg(?:\/day|\/d)?|mL\/kg(?:\/day|\/d)?|[µμ]g\/kg(?:\/day)?|IU(?:\/(?:day|kg))?|mg|[µμ]g|g|mL|%)(?![\w/])/gi;
    arms.forEach((a, k) => {
      compared.push(a);
      const lost = armWords[k].filter(w => !hasWord(w));
      if (lost.length) issues0.push(`Abstract arm “${clip(a, 80)}” – ${lost.map(w => `“${w}”`).join(', ')} not used for any group in the Materials and Methods, Results, tables or figure legends`);
      for (const d of a.matchAll(DOSE)) {
        // "2 mL/kg/day", "2 mL/kg per day", "2 mL/kg daily" and "2 mL/kg" are one dose
        const unit = d[2].replace(/μ/g, 'µ');
        const core = escRe(unit.replace(/\/(?:day|d)$/i, '')).replace(/\\\//g, '\\s*\\/\\s*').replace(/µ/g, '[µμ]');
        const re = new RegExp(`(?<![\\w.])${escRe(d[1])}\\s*${core}(?![a-z])`, 'i');
        if (!re.test(rest)) issues0.push(`Abstract arm “${clip(a, 80)}” – the dose ${d[1]} ${unit} is not given so in the Materials and Methods or Results`);
      }
      // an abbreviation or a description in brackets ("normal control (NC)", "control (vehicle)")
      for (const p of a.matchAll(/\(([^()\d]{1,40})\)/g)) {
        const q = p[1].trim();
        if (/^[A-Z][A-Z0-9+-]{1,9}$/.test(q)) { if (!new RegExp(`\\b${escRe(q)}\\b`).test(elsewhere)) (new RegExp(`\\b${escRe(q)}\\b`, 'i').test(elsewhere) ? minor0 : issues0).push(`Abstract arm “${clip(a, 80)}” – the abbreviation “${q}” is ${new RegExp(`\\b${escRe(q)}\\b`, 'i').test(elsewhere) ? 'written in another case' : 'not used'} in the Materials and Methods / Results`); }
        else if (!q.toLowerCase().split(/\s+/).filter(w => w.length >= 3).every(hasWord)) minor0.push(`Abstract arm “${clip(a, 80)}” – “${q}” is not used for this group in the Materials and Methods / Results`);
      }
    });
    // the order of the arms: their own words in the Methods' group description
    const gm = methods.search(/\b(?:divided|allocated|assigned|randomi[sz]ed|distributed|grouped)\b[^.]{0,80}\b(?:groups?|arms?)\b/i);
    if (arms.length >= 3 && gm >= 0) {
      const win = methods.slice(gm, gm + 2000).toLowerCase();
      const own = armWords.map((ws, k) => ws.filter(w => armWords.every((o, j) => j === k || !o.includes(w))));
      const pos = own.map(ws => (ws.length ? Math.min(...ws.map(w => win.indexOf(w)).filter(i => i >= 0), Infinity) : null));
      const placed = pos.map((p, k) => [p, k]).filter(([p]) => p != null && p !== Infinity);
      if (placed.length >= 3 && placed.some(([p], i) => i && p < placed[i - 1][0])) minor0.push(`The arms are listed in another order in the Materials and Methods than in the abstract (${arms.map(a => clip(a.replace(/\([^)]*\)/g, '').trim(), 30)).join('; ')})`);
    }
    const groupWords = /\b(?:groups?|arms?|cohorts?)\b/i.test(abstract);
    const studyGroups = groupWords || /\b(?:control|placebo|vehicle|sham|treated|untreated)\b/i.test(abstract) || /\b(?:divided|allocated|assigned|randomi[sz]ed|distributed)\b[^.]{0,80}\b(?:groups?|arms?)\b|\b(?:control|placebo|vehicle|sham|treatment)\s+groups?\b/i.test(rest);
    const minors = minor0.map(m => `Minor (for the editor): ${m}`);
    const extra = compared.length ? [`Groups compared: ${listOf(uniq(compared), 12)}`] : [];
    const ruleGroups = () => {
      if (issues0.length) return ans('no', `${issues0.length} group name(s) of the abstract not matching the Materials and Methods, Results, tables or figure legends`, [...issues0, ...minors, ...extra]);
      if (compared.length) return ans('yes', `The ${uniq(compared).length} group(s) of the abstract are named the same in the Materials and Methods, Results, tables and figure legends${minors.length ? `; ${minors.length} minor point(s)` : ''}`, [...minors, ...extra]);
      return studyGroups ? ans('yes', 'The abstract mentions the study groups without naming them (no labels, names or arms to differ from the other sections)') : ans('na', 'No study groups, arms or controls in the abstract or the Materials and Methods');
    };
    if (!abstract) items['abs-groups'] = ans('no', 'No abstract was found');
    else if (abstractAi?.groups && (studyGroups || compared.length)) {
      const ai8 = shown(abstractAi.groups.issues, [['aQuote', 'Abstract', abstract, 5], ['bQuote', 'Methods / Results', elsewhere, 5]]);
      items['abs-groups'] = aiPoint(abstractAi.groups.same, [...issues0, ...ai8, ...minor0.map(text => ({ text, major: false }))], compared.length ? `The ${uniq(compared).length} group(s) of the abstract are named the same in the Materials and Methods, Results, tables and figure legends` : 'The groups are named the same in the Abstract, Methods and Results', 'group name(s) differing between the Abstract and the other sections', extra);
      if (items['abs-groups'].value == null) items['abs-groups'] = ruleGroups();
    } else items['abs-groups'] = ruleGroups();
  }

  // ---- Keywords
  {
    const kl = (body.match(/\b(?:key\s*words?|index terms)\s*[:.–-]\s*([^\n]+)/i) || [])[1] || '';
    const sep = kl.includes(';') ? ';' : kl.includes(',') ? ',' : null;
    const kws = kl ? kl.split(/[;,]/).map(s => s.trim().replace(/\.$/, '')).filter(Boolean) : [];
    const problems = [];
    if (!kl) problems.push('No Keywords line found');
    else {
      if (sep !== ';' && kws.length > 1) problems.push('Separated by commas, not semicolons');
      const lower = kws.filter(k => !/^[A-Z0-9α-ω]/.test(k));
      if (lower.length) problems.push(`Not starting with a capital: ${lower.join(', ')}`);
      const sorted = [...kws].sort((a, b) => a.localeCompare(b, 'en', { sensitivity: 'base' }));
      if (sorted.join('|') !== kws.join('|')) problems.push(`Not in alphabetical order (expected: ${sorted.join('; ')})`);
    }
    items.keywords = ans(problems.length ? 'no' : 'yes', kl ? `Keywords: ${clip(kl, 200)}` : 'No Keywords line found', problems);
    // each keyword in the title, abstract or text (the Keywords line itself left out): every word of it, a plural or a
    // hyphen written either way counting as the same
    if (!kws.length) items['kw-present'] = ans('no', 'No Keywords line found');
    else {
      const rest = body.replace(kl, ' ').toLowerCase().replace(/[-‐–]/g, ' ');
      const stem = w => w.replace(/(?:ies|es|s)$/, '');
      const absent = kws.filter(k => {
        const ws = (k.toLowerCase().replace(/[-‐–]/g, ' ').match(/[\p{L}\p{N}]+/gu) || []).filter(w => w.length >= 3 && !/^(?:and|the|for|with)$/.test(w));
        return ws.length && !ws.every(w => rest.includes(stem(w)));
      });
      items['kw-present'] = ans(absent.length ? 'no' : 'yes', absent.length ? `${absent.length} of ${kws.length} keyword(s) never used in the title, abstract or text: ${absent.join('; ')}` : `All ${kws.length} keywords are used in the manuscript`, absent.map(k => `Not in the manuscript: ${k}`));
    }
  }

  // ---- Introduction
  {
    // the sentence the rules found, else the one the AI quoted (only when it is really in the text): a Yes always shows
    // the gap and the aim it rests on (10 Dec 2026: "Yes" with "No sentence stating a knowledge gap was found")
    const gap = intro.match(GAP_RE)?.[0] || quoted(ai?.gapSentence, intro);
    const aim = intro.match(AIM_RE)?.[0] || quoted(ai?.aimSentence, intro);
    if (ai) {
      const yes = ai.gapStated && ai.objectiveStated;
      const shown = !yes || (gap && aim);
      items['intro-gap'] = ans(yes ? 'yes' : 'no', `${ai.introReason} (read by AI)${shown ? '' : ` – the ${!gap ? 'knowledge gap' : 'aim'} sentence is not quoted below`}`, [gap ? `Gap: “${clip(gap, 200)}”` : 'No sentence stating a knowledge gap was found', aim ? `Aim: “${clip(aim, 200)}”` : 'No sentence stating the aim was found'], 'ai');
    }
    else items['intro-gap'] = ans(!intro ? 'no' : gap && aim ? 'yes' : 'no', !intro ? 'No Introduction heading was found' : `${gap ? 'A knowledge gap' : 'No knowledge gap'} and ${aim ? 'an aim' : 'no aim'} found in the Introduction`,
      [gap ? `Gap: “${clip(gap, 200)}”` : 'No sentence stating a knowledge gap', aim ? `Aim: “${clip(aim, 200)}”` : 'No sentence stating the aim'], 'manual');
  }

  {
    // references of the last five years; an older one counts as justified when it is a method, guideline, standard or
    // book (seminal and methodological sources the form allows)
    const now = new Date().getFullYear();
    const dated = refs.filter(r => Number.isFinite(r.year) && r.year > 1800 && r.year <= now + 1);
    const recent = dated.filter(r => r.year >= now - 5);
    const METHOD = /\b(?:method|methods|assay|determination|protocol|guideline|guidelines|technique|procedure|standard|pharmacopoeia|staining|quantification|measurement|estimation|reagent|validation|ICH|OECD|statistic\w*|software|manual|handbook)\b/i;
    const older = dated.filter(r => r.year < now - 5);
    const justified = older.filter(r => r.looksLikeBook || /book/.test(r.type || '') || METHOD.test(r.title || '') || METHOD.test(r.journal || ''));
    const counted = dated.length - justified.length;
    const share = counted ? recent.length / counted : 1;
    const label = r => `[${r.index}] ${r.firstAuthorSurname || r.authors?.[0]?.family || ''} (${r.year}) ${clip(r.title || r.raw, 90)}`;
    if (!dated.length) items['ref-recency'] = refs.length ? ans(null, 'The years of the references could not be read: the editor checks their recency', [], 'manual') : ans('no', 'No reference list was found');
    else items['ref-recency'] = ans(share >= 0.5 ? 'yes' : 'no', `${recent.length} of ${dated.length} references (${Math.round(recent.length / dated.length * 100)}%) are from ${now - 5}–${now}; ${older.length - justified.length} older one(s) are not methods, guidelines or books${justified.length ? ` (${justified.length} older method / guideline / book reference(s) kept)` : ''} – ${Math.round(share * 100)}% recent (at least 50% expected)`,
      share >= 0.5 ? [] : older.filter(r => !justified.includes(r)).sort((a, b) => a.year - b.year).map(r => `Older than 5 years: ${label(r)}`));
  }

  // ---- Materials and Methods
  const M = methods || body;
  {
    // the Abstract against the Methods (the AI reading), and the doses, durations and sample sizes the abstract states
    // looked for in the Methods (rules)
    const DOSE = /\b\d+(?:\.\d+)?\s*(?:mg|g|µg|μg|mcg|ng|mL|ml|IU|mmol|µmol|μmol)\s*\/\s*(?:kg|day|d|L|mL|ml)\b(?:\s*\/\s*day)?|\b\d+\s*(?:days|weeks|months|hours|h)\b|\bn\s*=\s*\d+/gi;
    const norm = s => s.toLowerCase().replace(/\s+/g, '').replace(/μ|µ/g, 'u');
    const absMeth = (abstract.match(/\b(?:methods?|materials and methods|design)\s*[:.]\s*([\s\S]*?)(?=\b(?:results?|findings)\s*[:.]|$)/i) || [])[1] || abstract;
    const mNorm = norm(`${methods} ${results}`);
    // a sample size counts when its number stands in the Methods or Results ("n=144", "144 patients"); a duration when
    // its number stands with the same unit ("14 days", "14-day")
    const mr = `${methods} ${results}`;
    const there = x => {
      const n = x.match(/^n\s*=\s*(\d+)$/i);
      if (n) return new RegExp(`(?<![\\d.])${n[1]}(?![\\d.])`).test(mr);
      const d = x.match(/^(\d+)\s*(day|week|month|hour|h)/i);
      if (d) return new RegExp(`(?<![\\d.])${d[1]}[\\s-]*${d[2]}`, 'i').test(mr);
      return mNorm.includes(norm(x));
    };
    const lost = uniq((absMeth.match(DOSE) || []).filter(x => !there(x)));
    const ruleIssues = lost.map(x => `Abstract: “${around(absMeth, absMeth.indexOf(x), x.length, 120)}” – ${x} not found in the Materials and Methods`);
    // the design and the techniques the abstract names must be in the Materials and Methods
    const named = uniq([...termsIn(absMeth, DESIGN_TERMS), ...termsIn(absMeth, TECHNIQUES)]);
    const methodTerms = new Set(termsIn(methods, [...DESIGN_TERMS, ...TECHNIQUES]));
    const termIssues = named.filter(t => !methodTerms.has(t)).map(t => `Abstract: “${around(absMeth, absMeth.toLowerCase().search(termRe(t)), t.length, 120)}” – ${t} is not described in the Materials and Methods`);
    const termMinor = [];
    const ruleMethods = () => (ruleIssues.length || termIssues.length
      ? ans('no', `${ruleIssues.length + termIssues.length} detail(s) of the abstract’s methods not found in the Materials and Methods`, [...ruleIssues, ...termIssues, ...termMinor])
      : ans('yes', `The abstract’s doses, durations, sample sizes${named.length ? `, design and techniques (${named.slice(0, 8).join(', ')})` : ''} are in the Materials and Methods${termMinor.length ? `; ${termMinor.length} minor point(s) for the editor` : ''}`, termMinor));
    if (!abstract || !methods) items['methods-abstract'] = !abstract ? ans('na', 'No abstract to compare') : narrative || type0.key === 'case-report' ? ans('na', `${narrative ? 'Narrative review' : 'Case report'}: no Materials and Methods section`)
      : ans('no', 'No Materials and Methods section was found to compare with the abstract’s methods');
    else if (abstractAi?.methods) {
      const issues = [...ruleIssues, ...termIssues, ...shown(abstractAi.methods.issues, [['aQuote', 'Abstract', abstract], ['bQuote', 'Methods', methods]])];
      items['methods-abstract'] = aiPoint(abstractAi.methods.same && !ruleIssues.length && !termIssues.length, issues, 'The abstract’s methods agree with the Materials and Methods (design, subjects, doses, durations, assays, statistics)', 'difference(s) between the abstract and the Materials and Methods', termMinor);
      if (items['methods-abstract'].value == null) items['methods-abstract'] = ruleMethods();
    } else items['methods-abstract'] = ruleMethods();
  }
  {
    const SUPPLIER = /Sigma|Aldrich|Merck|Thermo|Fisher|Invitrogen|Gibco|Bio-?Rad|Abcam|Cell Signaling|Santa Cruz|Roche|BDH|Fluka|Qiagen|Promega|Millipore|Beyotime|Solarbio|Elabscience|R&D Systems|BD Biosciences|Becton|Difco|Oxoid|HiMedia|Corning|Lonza|Shimadzu|Agilent|Waters|Bruker|Macklin|Aladdin|Sinopharm|TCI|Alfa Aesar|Acros|Cayman|MedChemExpress|MCE|Selleck|Proteintech|Servicebio|Dojindo|Takara|Vazyme|Yeasen|Biosharp|Jiancheng|Beyotime|Wako|Fujifilm|Tocris|Calbiochem|Biolegend|eBioscience|Cusabio|Novus|Affinity|ABclonal|Zen-?Bio|Life Technologies|Applied Biosystems|Illumina|PeproTech|Hyclone|Biological Industries|Leica|Zeiss|Olympus|Nikon|Sysmex|[A-Z][A-Za-z]+ (?:Co\.|Ltd\.?|Inc\.?|GmbH|Corporation|Company|Pharma(?:ceuticals)?|Laborator(?:y|ies)|Scientific|Chemicals?|Biotech(?:nology)?)/;
    // (statistical and modelling software is the software point's, not a chemical's manufacturer)
    const SOFTWARE = /SPSS|GraphPad|SAS Institute|StataCorp|Minitab|MathWorks|OriginLab|Stat-Ease|Chemical Computing|Schr[öo]dinger|Microsoft|Design-?Expert/i;
    const sup = [...M.matchAll(/\(([^()]{3,160}?)\)/g)].map(m => m[1].trim()).filter(s => SUPPLIER.test(s) && !SOFTWARE.test(s))
      // "purchased from Sigma-Aldrich (St. Louis, MO, USA)": the company before the brackets, its place in them
      .concat([...M.matchAll(/\b(?:purchased|obtained|procured|supplied|bought|provided|gifted|donated|received)\b[^.()]{0,60}?\b(?:from|by)\s+([A-Z][\w&.'-]*(?:\s+[A-Z][\w&.'-]*){0,3})\s*\(([^()\d]{2,80})\)/g)].map(m => `${m[1]}, ${m[2].trim()}`));
    // each company once: its place may be given at its first mention only ("Abcam (Cambridge, UK)" ... "(1:5000; Abcam, Cat# ab6789)")
    const company = s => (s.match(SUPPLIER) || [s])[0].toLowerCase().replace(/[^a-z]/g, '').slice(0, 12);
    const byCompany = new Map();
    for (const s of sup) { const k = company(s); byCompany.set(k, [...(byCompany.get(k) || []), s]); }
    const lab = /\b(?:chemicals?|reagents?|solvents?|kits?|antibod(?:y|ies)|media|reference standards?|purchased|procured|obtained from|supplied by|were (?:of )?analytical grade)\b/i.test(M);
    if (!sup.length && !lab) items.chemicals = ans('na', 'No chemicals, drugs or reagents described');
    else {
      const placed = s => COUNTRIES.test(s);
      const noCountry = [...byCompany.values()].filter(v => !v.some(placed)).map(v => v[0]);
      const noCity = [...byCompany.values()].filter(v => v.some(placed) && !v.some(s => placed(s) && s.split(',').length >= 3)).map(v => v.find(placed));
      const purity = /\bpurity\b|\d{2}(?:\.\d+)?\s*%\s*pure|\bpure\s*\(?\s*(?:≥|>)?\s*\d{2}|(?:≥|>)\s*\d{2}(?:\.\d+)?\s*%\s*(?:purity|pure|\(HPLC\))|analytical(?:\s+reagent)?\s+grade|HPLC grade|\bAR grade|reagent grade|pharmaceutical grade|\bUSP grade/i.test(M);
      const cas = /\bCAS(?:\s*(?:No\.?|number|RN))?\s*[:#]?\s*\d{2,7}-\d{2}-\d\b/i.test(M);
      const cat = /\b(?:Cat(?:alog(?:ue)?)?\.?\s*(?:No\.?|number|#)|Product\s*No\.?|Lot\s*No\.?|Art\.?\s*No\.?)\s*[:#]?\s*[A-Z0-9-]{3,}|\bCat#\s*[A-Z0-9-]{3,}/i.test(M);
      const gaps = [];
      if (!sup.length) gaps.push('No manufacturer given in brackets for the chemicals / drugs');
      if (noCountry.length) gaps.push(...noCountry.slice(0, 8).map(s => `Manufacturer without country: (${s})`));
      if (noCity.length) gaps.push(...noCity.slice(0, 8).map(s => `Manufacturer without city: (${s})`));
      // purity, CAS and catalogue numbers are asked of laboratory chemicals, not of the medicines of a clinical study
      if (!humanType || lab && /\breagents?|chemicals?\b/i.test(M)) {
        if (!purity) gaps.push('No purity (%) or grade stated');
        if (!cas) gaps.push('No CAS numbers');
        if (!cat) gaps.push('No catalogue numbers');
      }
      items.chemicals = ans(gaps.length ? 'no' : 'yes', `${byCompany.size} manufacturer(s) named; purity ${purity ? 'stated' : 'not stated'}, CAS numbers ${cas ? 'given' : 'not given'}, catalogue numbers ${cat ? 'given' : 'not given'}`, gaps);
    }
  }
  {
    // human participants: a clinical / observational study, or patients enrolled or recruited (not "No patient identifiers"
    // in a study of bacterial isolates)
    // ("Only one isolate per patient was included" is about isolates)
    const enrolled = /\b(?:patients|participants|volunteers|subjects|respondents|individuals|women|men|children)\b(?:(?!isolates?|samples?|specimens?|strains?|cultures?)[^.]){0,100}\bwere (?:enrolled|recruited|included|selected|randomi[sz]ed|screened|interviewed|surveyed)\b|\b(?:enrolled|recruited) (?:\d+ )?(?:patients|participants|volunteers|subjects)\b/i.test(M);
    const human = (humanType && type0.key !== 'case-report') || enrolled || /\b(?:inclusion|exclusion|eligibility) criteria\b/i.test(M);
    const animal = type0.key === 'animal' || /\b(?:rats|mice|rabbits|guinea pigs|hamsters|animals)\b[^.]{0,80}\bwere (?:housed|divided|randomly|acclimati[sz]ed|kept|maintained|allocated|used|purchased|obtained)\b/i.test(M);
    if (!human && animal) {
      // an animal study: which animals were taken (species / strain, sex, weight or age) and which left out (healthy,
      // pathogen-free, excluded, acclimatised)
      const q = re => M.match(new RegExp(`[^.]*${re.source}[^.]*\\.`, 'i'));
      const sex = q(/\b(?:male|female|both sexes)\b/), size = q(/\b\d+(?:\.\d+)?\s*(?:[-–]|to)\s*\d+(?:\.\d+)?\s*(?:g|kg|grams?)\b|\bweigh(?:ing|ed)\b|\baged?\s+\d+|\b\d+\s*(?:[-–]\s*\d+\s*)?(?:weeks?|months?)\s*(?:old|of age)\b/);
      const out = q(/\b(?:healthy|disease[- ]free|pathogen[- ]free|SPF|excluded|exclusion|acclimati[sz]\w*)\b/);
      const miss = [!sex && 'sex', !size && 'weight or age range', !out && 'health status / exclusions (healthy, pathogen-free, excluded)'].filter(Boolean);
      items.criteria = ans(miss.length ? 'no' : 'yes', `Animal study: ${miss.length ? `not stated – ${miss.join(', ')}` : 'sex, weight / age and health status of the animals stated'}`, [sex && `“${clip(sex[0], 180)}”`, size && size !== sex && `“${clip(size[0], 180)}”`, out && out !== sex && out !== size && `“${clip(out[0], 180)}”`].filter(Boolean));
    } else if (!human) items.criteria = ans('na', 'No human participants or animals (no inclusion / exclusion criteria needed)');
    else {
      // the stated criteria first ("Inclusion criteria: ..."), else a sentence including participants
      const inc = M.match(/[^.]*\b(?:inclusion|eligibility) criteria\b[^.]*\./i) || M.match(/[^.]*\b(?:inclusion criteria|eligibility criteria|were included if|eligible if|included (?:patients|participants|subjects|individuals|cases|those) (?:who|with|aged)|(?:patients|participants|subjects|individuals|cases)[^.]{0,80}\bwere (?:included|eligible))\b[^.]*\./i);
      const exc = M.match(/[^.]*\b(?:exclusion criteria|were excluded if|excluded (?:patients|participants|subjects|individuals|cases|those)|(?:patients|participants|subjects|individuals|cases|those|women|men|children)[^.]{0,120}\bwere excluded)\b[^.]*\./i);
      items.criteria = ans(inc && exc ? 'yes' : 'no', `Inclusion criteria ${inc ? 'found' : 'not found'}; exclusion criteria ${exc ? 'found' : 'not found'}`, [inc && `Inclusion: “${clip(inc[0], 200)}”`, exc && `Exclusion: “${clip(exc[0], 200)}”`].filter(Boolean));
    }
  }
  {
    const lines0 = M.match(/\b(?:HeLa|MCF-?7|MDA-MB-?\d+|A549|HepG-?2|Huh-?7|HEK-?293T?|RAW\s?264\.7|Caco-?2|PC-?3|PC12|SH-SY5Y|HCT-?116|HT-?29|SW480|Vero|L929|NIH[- ]?3T3|THP-1|Jurkat|U87(?:MG)?|U251|K562|HUVECs?|LNCaP|DU145|BEAS-2B|H9c2|HaCaT|B16(?:F10)?|4T1|SiHa|C-33A|MC3T3-E1|BV-?2|HL-?60|Hep3B|SK-OV-3|A2780|SGC-?7901|MGC-?803|HCT-?8|LoVo|T24|U2OS|MG-?63|Saos-?2|ARPE-?19|bEnd\.3|IEC-?6|L02|LO2)\b|\bcell lines?\b/gi) || [];
    if (!lines0.length) items['cell-lines'] = ans('na', 'No cell lines used');
    else {
      const auth = M.match(/[^.]*\b(?:authenticat\w*|STR (?:profil\w*|analysis|typing)|short tandem repeat|mycoplasma)\b[^.]*\./i);
      const source = /\b(?:ATCC|American Type Culture Collection|ECACC|DSMZ|Cell Bank|JCRB|RIKEN|CCTCC)\b/i.test(M);
      items['cell-lines'] = ans(auth ? 'yes' : 'no', `Cell lines: ${listOf(uniq(lines0), 10)}. ${auth ? 'Authentication stated' : 'No authentication (STR profiling) or mycoplasma testing stated'}${source ? '; source cell bank named' : '; no cell bank named'}`, auth ? [`“${clip(auth[0], 220)}”`] : []);
    }
  }
  {
    const TOOLS = /\b(?:AutoDock(?: Vina)?|PyMOL|Discovery Studio|Schr[öo]dinger|Maestro|GROMACS|AMBER|SwissADME|SwissTargetPrediction|pkCSM|ProTox|Cytoscape|STRING|KEGG|DAVID|Metascape|GeneCards|TCMSP|DisGeNET|OMIM|PubChem|UniProt|PDB|Protein Data Bank|TCGA|GEO|GSE\d+|GEPIA|UALCAN|R package|Bioconductor|limma|DESeq2|edgeR|ClusterProfiler|Python|scikit-learn|TensorFlow|MATLAB|Gaussian|ChemDraw|Open Babel|MOE)\b/g;
    const comp = /\b(?:molecular docking|network pharmacology|bioinformatic\w*|in silico|molecular dynamics|machine learning|ADMET)\b/i.test(body) || (body.match(TOOLS) || []).length >= 2;
    if (!comp) items.computational = ans('na', 'Not a computational study');
    else {
      const tools = uniq((body.match(TOOLS) || []).filter(t => !/^GSE\d+$/.test(t)));
      // a version is asked of software; a database (KEGG, PubChem, GEO, PDB ...) is dated by its access date instead
      const DATABASE = /^(?:STRING|KEGG|DAVID|Metascape|GeneCards|TCMSP|DisGeNET|OMIM|PubChem|UniProt|PDB|Protein Data Bank|TCGA|GEO|GEPIA|UALCAN|SwissADME|SwissTargetPrediction|pkCSM|ProTox)$/;
      const noVersion = tools.filter(t => !DATABASE.test(t) && t !== 'R package').filter(t => !new RegExp(`${t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[^.;\\n]{0,40}?(?:v(?:ersion)?\\.?\\s*\\d|\\b\\d+\\.\\d+|release\\s*\\d|\\(\\s*\\d{4}\\s*\\))`, 'i').test(body));
      const access = /\b(?:accessed|access(?:ed)? on|date of access|retrieved|downloaded) (?:on )?[^.]{0,30}\d{4}/i.test(body);
      const cutoff = /\b(?:cut-?off|threshold|score\s*[>≥]|\|?log2?\s*FC\|?|FDR|adj(?:usted)?\.?\s*p|q-?value|binding (?:energy|affinity)\s*[<≤])/i.test(body);
      const repro = /\b(?:grid box|exhaustiveness|random seed|parameters? (?:were|was) set|default parameters|code (?:is )?available|GitHub|supplementary (?:code|script))/i.test(body);
      const gaps = [];
      if (noVersion.length) gaps.push(`No version / release number: ${noVersion.join(', ')}`);
      if (!access && tools.some(t => DATABASE.test(t))) gaps.push(`No access dates for the databases (${tools.filter(t => DATABASE.test(t)).join(', ')})`);
      if (!cutoff) gaps.push('No cut-off values stated');
      if (!repro) gaps.push('No parameters / settings for reproducing the analysis');
      items.computational = ans(gaps.length ? 'no' : 'yes', `Tools and databases: ${listOf(tools, 12)}`, gaps);
    }
  }
  {
    const SW = /\b(?:IBM SPSS(?: Statistics)?|SPSS|GraphPad Prism|GraphPad|Prism|SAS|Stata|Minitab|R software|R version|R \(version|RStudio|MATLAB|OriginPro|Origin|JMP|Statistica|MedCalc|Microsoft Excel|Excel|Jamovi|JASP|Design-?Expert|EViews)\b/;
    // every passage naming the software (a sentence split at "version 8." lost the rest); the Statistical analysis
    // paragraph first (a manuscript naming R for its gene lists and SPSS for its statistics is judged on SPSS)
    const statAt = body.search(/\n\s*(?:\d+(?:\.\d+)*\.?\s*)?statistic(?:al|s)(?: analys[ie]s| methods?)?\s*\n/i);
    const SWg = new RegExp(SW.source, 'g');
    const passages = [...body.matchAll(SWg)].map(x => ({ at: x.index, s: body.slice(Math.max(0, body.lastIndexOf('.', x.index - 1) + 1, x.index - 120), Math.min(body.length, x.index + 220)).replace(/\s+/g, ' ') }))
      .sort((a, b) => (statAt >= 0 && a.at > statAt && a.at < statAt + 3000 ? 0 : 1) - (statAt >= 0 && b.at > statAt && b.at < statAt + 3000 ? 0 : 1) || a.at - b.at);
    const stats = /\b(?:ANOVA|t-?test|chi-?square|Mann|Kruskal|Wilcoxon|regression|statistical(?:ly)? (?:analysis|significan))\b/i.test(body);
    if (!passages.length) items['stat-software'] = stats ? ans('no', 'Statistics are reported but no statistical software is named') : ans('na', 'No statistical analysis');
    else {
      const judge = s => {
        const version = /\b(?:version|ver\.?|v\.?)\s*\d|\b(?:SPSS|Prism|Stata|Minitab|SAS|Origin(?:Pro)?|JMP|Excel|Statistica|MedCalc|Design-?Expert)\s+(?:Statistics\s+)?\d+(?:\.\d+)*|\bR\s+\d\.\d|\b\d+\.\d+(?:\.\d+)?\s*(?:software|\()/i.test(s);
        const publisher = /\b(?:IBM|GraphPad Software|GraphPad|SAS Institute|StataCorp|Minitab(?: Inc| LLC)|R Core Team|R Foundation|MathWorks|OriginLab|Microsoft|StatSoft|MedCalc Software|Posit|RStudio|Stat-Ease|Inc\.?|Corp\.?|Corporation|LLC|Ltd\.?|GmbH)\b/.test(s);
        return [!version && 'version number', !publisher && 'publisher', !COUNTRIES.test(s) && 'country'].filter(Boolean);
      };
      const judged = passages.slice(0, 6).map(p => ({ ...p, gaps: judge(p.s) }));
      const best = judged.find(p => !p.gaps.length) || judged[0];
      items['stat-software'] = ans(best.gaps.length ? 'no' : 'yes', `“${clip(best.s.trim(), 260)}”`, best.gaps.length ? [`Missing: ${best.gaps.join(', ')}`] : []);
    }
  }

  // ---- Results
  const sectionsAi = await sectionsAiP;
  {
    if (!resultsText.trim()) items['results-methods'] = narrative || type0.key === 'case-report' ? ans('na', `${narrative ? 'Narrative review' : 'Case report'}: no Results section`) : ans('no', 'No Results section was found to compare with the Materials and Methods');
    else if (!methods) items['results-methods'] = type0.key === 'case-report' ? ans('na', 'Case report: no Materials and Methods section') : ans('no', 'No Materials and Methods section was found to describe how the Results were obtained');
    else {
      // the techniques: a result obtained by a technique the Methods do not describe is a difference; a technique the
      // Methods describe whose result is not reported is listed for the editor (a kit may be named without its assay)
      const mT = termsIn(methods, TECHNIQUES), rT = termsIn(resultsText, TECHNIQUES);
      const noMethod = rT.filter(t => !mT.includes(t)).map(t => `Results: “${around(resultsText, resultsText.toLowerCase().search(termRe(t)), t.length, 120)}” – ${t} is not described in the Materials and Methods`);
      const noResult = mT.filter(t => !rT.includes(t) && !termsIn(results, TECHNIQUES).includes(t)).map(t => `Minor (for the editor): ${t} is described in the Materials and Methods but its result is not named in the Results`);
      const ruleResults = () => (noMethod.length ? ans('no', `${noMethod.length} result(s) obtained by a technique the Materials and Methods do not describe`, [...noMethod, ...noResult])
        : ans('yes', `${rT.length ? `Every technique the Results report (${rT.slice(0, 8).join(', ')}) is described in the Materials and Methods` : 'The Results report no technique that the Materials and Methods do not describe'}${noResult.length ? `; ${noResult.length} minor point(s) for the editor` : ''}`, noResult));
      if (sectionsAi?.results) {
        const issues = [...noMethod, ...shown(sectionsAi.results.issues, [['aQuote', 'Results', results], ['bQuote', 'Methods', methods]])];
        items['results-methods'] = aiPoint(sectionsAi.results.same && !noMethod.length, issues, 'Every result has its method described, and every planned outcome is reported', 'result(s) not matching the Materials and Methods', noResult);
        if (items['results-methods'].value == null) items['results-methods'] = ruleResults();
      } else items['results-methods'] = ruleResults();
    }
  }
  {
    const R0 = main;
    // an abbreviation in brackets before a citation stays as it is: "tumour necrosis factor (TNF-α) (Smith et al., 2020)"
    const abbrThenCite = s => { const m = s.match(/^\(\s*([^()]{1,15}?)\s*\)\s*[([]\s*([^()[\]]*)\s*[)\]]$/); return !!m && /[A-Z]/.test(m[1]) && !/\s{2,}|=|\d\s*%/.test(m[1]) && (/\bet al\b|\b(?:19|20)\d\d[a-z]?\b/.test(m[2]) || /^\d+(?:\s*[,–-]\s*\d+)*$/.test(m[2].trim())); };
    const hits = [...R0.matchAll(/\([^()\n]{1,80}\)\s*\([^()\n]{1,80}\)|\[[^[\]\n]{1,80}\]\s*\[[^[\]\n]{1,80}\]|\)\s*\[[^[\]\n]{1,80}\]|\][ \t]*\([^()\n]{1,80}\)/g)]
      .filter(m => !/^\(\s*[a-z]\s*\)\s*\(\s*[a-z]\s*\)$/i.test(m[0]) && !abbrThenCite(m[0]));
    items.brackets = ans(hits.length ? 'no' : 'yes', hits.length ? `${hits.length} place(s) with two bracketed expressions side by side – combine them in one bracket, separated by “;”` : 'No adjacent brackets (an abbreviation in brackets before a citation is allowed)', hits.slice(0, 15).map(m => `“${around(R0, m.index, m[0].length, 120)}”`));
  }
  {
    const all = `${main} ${tables.map(t => `${t.rows.flat().join(' ')} ${t.footnote}`).join(' ')}`;
    const count = re => (all.match(re) || []).length;
    const sd = count(/±\s*(?:SD|S\.D\.?)\b|\bmean\s*(?:±|\+\/-)\s*(?:standard deviation|SD|S\.D\.?)\b|\bstandard deviation\b/gi);
    const sem = count(/±\s*(?:SEM|S\.E\.M\.?|SE|S\.E\.?)\b|\bmean\s*(?:±|\+\/-)\s*(?:standard error|SEM|SE)\b|\bstandard error\b/gi);
    const med = count(/\bmedian\s*\(\s*(?:range|IQR|interquartile|min)/gi);
    const pm = count(/\d\s*±\s*\d/g);
    const kinds = [sd && `Mean ± SD (${sd}×)`, sem && `Mean ± SEM (${sem}×)`, med && `Median (range / IQR) (${med}×)`].filter(Boolean);
    if (!pm && !kinds.length) items.variation = ans('na', 'No mean ± variation or median values reported');
    else if (pm && !kinds.length) items.variation = ans('no', `${pm} value(s) written as “x ± y” but the text, tables and legends never say whether ± is SD or SEM`);
    else items.variation = ans(sd && sem ? 'no' : 'yes', sd && sem ? `Both SD and SEM are used: ${kinds.join(', ')} – report one consistently` : `Reported as ${kinds.join(', ')}`, []);
  }
  items['results-figures'] = ans(null, 'The values drawn in the figures cannot be read from the file: the editor compares the Results text with each figure', [], 'manual');
  {
    // the tables the manuscript has: those read from the Word file, and those only captioned or cited (pasted as pictures)
    const R1 = withoutTables(results || main);
    const Q = quotesOf(R1, 'table');
    const captioned = uniq(lines.filter(l => /^\s*Table\s*\d+\s*[.:–-]/i.test(l)).map(l => +l.match(/\d+/)[0]));
    const readNos = uniq(tables.filter(t => t.number != null).map(t => t.number));
    const allNos = uniq([...readNos, ...captioned, ...Q.keys()]).sort((a, b) => a - b);
    // supplementary tables cited in the Results but not in the file
    const suppCited = uniq([...R1.matchAll(/\b(?:Supplementary\s+)?Tables?\s*(S\d+)/gi)].map(m => m[1].toUpperCase()));
    const suppHave = new Set(lines.filter(l => /^\s*(?:Supplementary\s+)?Table\s*S\d+\s*[.:–-]/i.test(l)).map(l => l.match(/S\d+/i)[0].toUpperCase()));
    const suppLines = suppCited.filter(s => !suppHave.has(s)).map(s => `Table ${s}: cited in the Results but not in the file – its values cannot be compared until the supplementary file is sent`);
    const quoted = n => { const q = Q.get(n); return q ? q.values.map(v => v.x) : []; };
    const unreadLine = n => `Table ${n}: ${quoted(n).length ? `the Results quote ${listOf(quoted(n), 10)} from it` : 'cited without values'} – the table is a picture (or embedded object) in the file, so its cells cannot be read`;
    if (!tables.length) {
      items['results-tables'] = !allNos.length && !suppCited.length ? ans('na', 'The manuscript has no tables and the Results cite none')
        : ans(null, `${allNos.length ? `${allNos.map(n => `Table ${n}`).join(', ')} ${word ? 'cannot be read from the file (pasted as pictures or embedded objects)' : 'can only be read from a Word file'}` : 'Only supplementary tables are cited'}: the values the Results quote from them are listed for comparison`,
          [...allNos.map(unreadLine), ...suppLines], 'manual');
    } else {
      // numbers in Results sentences that cite a table must be in that table. The tables' own text (the text of the
      // Word file holds them too) is left out, and a sentence whose values are none of the table's (an equation, a
      // value from elsewhere that cites the table for context) is not a quotation of it
      const bad = [], swapped = [];
      let checked = 0;
      const context = new Set(); // sentences citing a table for context: their values are none of the table's
      // a table's columns and the words naming only that column ("Multimodal rehabilitation group (n=86)": multimodal,
      // rehabilitation), for a value quoted with one group's name but standing under another group's column
      const GENERIC = /^(?:group|groups|treatment|treated|mean|means|value|values|before|after|baseline|total|week|weeks|days?|month|months|post|pre|score|scores|level|levels|indicators?|parameters?|characteristics|variables?|effect|size|difference|p-value)$/i;
      const columnsOf = t => {
        const head = Array.from({ length: Math.max(...t.rows.map(r => r.length)) }, (x, j) => t.rows.slice(0, 2).map(r => r[j] || '').join(' '));
        const ws = head.map(hd => new Set((hd.toLowerCase().match(/[a-zα-ω][a-zα-ω-]{3,}/g) || []).filter(w => !GENERIC.test(w))));
        return head.map((hd, j) => ({ j, own: [...ws[j]].filter(w => ws.every((o, k) => k === j || !o.has(w))) }));
      };
      for (const s of sentencesOf(R1)) {
        // a table row, or an equation citing the table ("Y = 3.8868 + 0.0255A − 0.0538B ...")
        if ((s.match(/\t/g) || []).length >= 3 || /\bequation\b/i.test(s) || (s.match(/\d\s*[A-Z]{0,2}\s*[+−–-]\s*\d+\.\d+/g) || []).length >= 3) continue;
        // each number belongs to the citation that follows it ("45.2 U/L (Table 1) ... 32.5% (Fig. 2)")
        let from = 0;
        const cites = [...s.matchAll(/\bTables?\s*(\d+)|\bFig(?:ure)?s?\.?\s*\d+/gi)];
        for (const [ci, c] of cites.entries()) {
          let seg = s.slice(from, c.index);
          from = c.index + c[0].length;
          if (!c[1]) continue;
          // "Table 2 shows that the yield was 4.52%", "As listed in Table 3, ...": the values after the sentence's last
          // citation (G.P isofraxidin, 8 Dec 2026: 10 tables, "the Results text quotes no values from them")
          if (!/\d\.\d|\d\s*%/.test(seg) && ci === cites.length - 1) seg = s.slice(from);
          const n = +c[1];
          const ts = tables.filter(t => t.number === n);
          const tt = ts.map(t => t.rows.flat().join(' | ')).join(' | ');
          if (!tt) continue;
          const have = numbersIn(tt);
          // p-values and test statistics are not table values ("p = 0.601", "χ² = 8.78", "r = 0.554")
          const xs = uniq([...seg.matchAll(/(?<![\w.])\d+\.\d+(?:\s*%)?|(?<![\w.])\d+\s*%/g)].filter(v => !/(?:\bp|\bP|[χtFrZ]²?|df)\s*[=<>≤≥]\s*$/.test(seg.slice(Math.max(0, v.index - 6), v.index))).map(v => v[0].replace(/\s+/g, '')))
            .filter(x => !/^0\.0[15]$|^0\.001$/.test(x));
          const miss = xs.filter(x => !hasNumber(x, have));
          if (xs.length >= 3 && miss.length >= xs.length * 0.7) { context.add(s); continue; }
          checked += xs.length;
          for (const x of miss) bad.push(`${x} (Table ${n}): “${clip(s, 160)}”`);
          // one value quoted with one group's name, standing in the table only under another group's column
          const found = xs.filter(x => hasNumber(x, have));
          if (found.length === 1 && ts.length === 1) {
            const cols = columnsOf(ts[0]);
            const segL = seg.toLowerCase();
            const named = cols.filter(col => col.own.some(w => segL.includes(w)));
            const where = cols.filter(col => ts[0].rows.slice(1).some(r => hasNumber(found[0], numbersIn(r[col.j] || ''))));
            if (named.length === 1 && where.length && where.every(col => col.j !== named[0].j) && where.some(col => col.own.length))
              swapped.push(`${found[0]} (Table ${n}): quoted for “${named[0].own.join(' ')}” but it stands under “${clip(ts[0].rows[0][where[0].j] || ts[0].rows[1]?.[where[0].j], 50)}” in the table – “${clip(s, 140)}”`);
          }
        }
      }
      // the analysis behind the answer: each table, how the Results cite it and what they quote from it
      const perTable = allNos.map(n => {
        const q = Q.get(n);
        if (!readNos.includes(n)) return unreadLine(n);
        if (!q) return `Table ${n}: not cited in the Results text`;
        const have = numbersIn(tables.filter(t => t.number === n).map(t => t.rows.flat().join(' | ')).join(' | '));
        const own = q.values.filter(v => !context.has(v.s));
        const vals = own.map(v => `${v.x} ${hasNumber(v.x, have) ? '(in the table)' : '(NOT in the table)'}`);
        const ctx = q.values.length - own.length;
        return `Table ${n}: cited ${q.sentences.length}× – ${vals.length ? `values quoted: ${vals.join(', ')}` : `no values quoted from it (“${clip(q.sentences[0], 110)}”)`}${ctx ? `; ${ctx} value(s) in sentences that cite it only for context` : ''}`;
      });
      // the tables' own arithmetic: percentages of their n, totals, changes and fold-changes, GRIM of mean scores
      const arith = tables.map(t => tableArithmetic(t, t.number != null ? `Table ${t.number}` : `Table “${clip(t.caption || t.rows[0]?.join(' ') || '', 30)}”`));
      const calcN = arith.reduce((s, a) => s + a.checked, 0);
      const calcMajor = arith.flatMap(a => a.issues.filter(i => i.major).map(i => i.text));
      const calcMinorN = arith.reduce((s, a) => s + a.issues.filter(i => !i.major).length, 0);
      // (the rounding points of one table in one line when there are many: "37 (68.51%)" truncated, not rounded)
      const calcMinor = arith.flatMap(a => {
        const m = a.issues.filter(i => !i.major).map(i => i.text);
        if (m.length <= 3) return m.map(x => `Minor (for the editor): ${x}`);
        const name = m[0].split(',')[0];
        return [`Minor (for the editor): ${name}: ${m.length} percentages not rounded correctly from their n (e.g., ${m.slice(0, 3).map(x => x.replace(/^[^:]*:\s*/, '').replace(/\s*\(rounding\)$/, '')).join('; ')})`];
      });
      const calcSay = calcN ? `; table arithmetic: ${calcN} calculation(s) checked (percentages of n, totals, differences, GRIM), ${calcMajor.length ? `${calcMajor.length} wrong` : 'all correct'}${calcMinorN ? `, ${calcMinorN} rounding point(s)` : ''}` : '';
      // values of the Results text, cited or not, that stand in a table (the text repeating the tables' results)
      const allTable = numbersIn(tables.map(t => t.rows.flat().join(' | ')).join(' | '));
      const loose = uniq((R1.match(/(?<![\w.])\d+\.\d+(?:\s*%)?/g) || []).map(x => x.replace(/\s+/g, '')).filter(x => !/^0\.0[15]$|^0\.001$/.test(x)));
      const inTables = loose.filter(x => hasNumber(x, allTable));
      const problems = bad.length + swapped.length + calcMajor.length;
      const textSay = checked ? (bad.length || swapped.length ? `${bad.length + swapped.length} of ${checked} values quoted from the tables are not in the table cited${swapped.length ? ` (${swapped.length} under another group’s column)` : ''}` : `All ${checked} values quoted from the tables match the table cited`)
        : inTables.length ? `The Results text quotes no values next to its table citations; ${inTables.length} of its values are found in the tables (${listOf(inTables, 6)}) and none contradicts them`
          : `The Results text quotes no values from the ${tables.length} table(s)`;
      items['results-tables'] = ans(problems ? 'no' : 'yes', `${textSay}${calcSay}`, [...bad, ...swapped, ...calcMajor, ...suppLines, ...calcMinor, ...perTable]);
    }
  }

  // ---- Figures
  // (and the Word file's paragraphs: captions in text boxes, or in the table cell under a figure)
  const capLines = new Set(caps.map(c => c.text));
  const textNoCaps = lines.filter(l => !capLines.has(l.trim())).join('\n');
  const subject = subjectAbbreviations(title, (body.match(/\b(?:key\s*words?|index terms)\s*[:.–-]\s*([^\n]+)/i) || [])[1] || '');
  const absDefs = abbreviationCheck(body.slice(S.at('abstract')?.start ?? 0), body).defined;
  let figCited = [];
  {
    const order = callouts(textNoCaps.slice(mainStart > 0 ? Math.max(0, textNoCaps.indexOf(main.slice(0, 40))) : 0), 'fig');
    // a caption for a range ("Fig. 3c-6f") numbers each figure of it
    const numbered = uniq(caps.flatMap(c => Array.from({ length: c.to - c.n + 1 }, (x, k) => c.n + k)));
    const groups = caps.filter(c => c.to > c.n).map(c => Array.from({ length: c.to - c.n + 1 }, (x, k) => c.n + k));
    figCited = order;
    if (!order.length && !numbered.length) items['fig-order'] = ans('na', 'The manuscript has no figures');
    else {
      const problems = orderCheck(order, numbered, 'fig', groups);
      if (!numbered.length) problems.push(`cited but the manuscript has no figure captions: ${order.map(n => `Fig. ${n}`).join(', ')}`);
      items['fig-order'] = ans(problems.length ? 'no' : 'yes', problems.length ? `Figure citations out of order or missing` : `Figures ${order.join(', ')} cited in order`, problems);
    }
  }
  {
    const figInfo = figures.map(f => ({ name: f.name, ...RS.imageInfo(f.buffer, f.name) }));
    const fc = !figInfo.length && buffer ? await RS.measureFigures(buffer, filename).catch(() => null) : null;
    const tiff600 = f => f.format === 'TIFF' && f.dpi != null && f.dpi >= 570;
    const named = f => `${f.name} (${f.format}${f.dpi ? `, ${f.dpi} dpi` : ', resolution not recorded'})`;
    const list = figInfo.length ? figInfo : fc?.checked ? fc.figures : [];
    if (list.length) {
      const bad = list.filter(f => !tiff600(f));
      items['fig-tiff'] = ans(bad.length ? 'no' : 'yes', `${list.length} ${figInfo.length ? 'figure file' : 'picture'}(s): ${list.length - bad.length} TIFF at 600 dpi${figInfo.length ? '' : ` (pictures inside the Word file${caps.length ? ` for ${caps.length} figure(s)` : ''}; upload the figure files for their own resolution)`}`, bad.map(f => `Not TIFF at 600 dpi: ${named(f)}`));
    } else if (caps.length || figCited.length) items['fig-tiff'] = ans('no', fc?.reason === 'pdf' ? 'The manuscript is a PDF: upload the figure files to check their format and resolution' : `${caps.length ? `${caps.length} figure caption(s)` : `${figCited.length} figure(s) cited`} but no figure files or pictures in the Word file to check: upload the figure files`);
    else items['fig-tiff'] = ans('na', 'The manuscript has no figures');
  }
  // figures cited in the text without captions in the file are still figures to look at
  const hasFigs = caps.length > 0 || figCited.length > 0;
  if (!hasFigs) items['results-figures'] = ans('na', 'The manuscript has no figures');
  items['fig-panels'] = ans(hasFigs ? null : 'na', hasFigs ? 'Panel letters are drawn inside the figures: to be checked for bold letters in the top-left corner of each panel' : 'The manuscript has no figures', [], hasFigs ? 'manual' : 'auto');
  const TESTS = /ANOVA|analysis of variance|t-?test|Tukey|Dunnett|Bonferroni|Sidak|Šidák|Newman|Duncan|chi-?square|χ2|χ²|Mann|Kruskal|Wilcoxon|Fisher|Student|LSD|post[- ]hoc|log-?rank|Mantel|Friedman|Holm|Scheff|Pearson|Spearman|regression|Games-Howell/i;
  {
    if (!caps.length) items['fig-captions'] = figCited.length ? ans('no', `${figCited.length} figure(s) cited in the text but no figure captions in the manuscript`, [`Add the captions of ${figCited.map(n => `Fig. ${n}`).join(', ')}`]) : ans('na', 'No figure captions found');
    else {
      const det = [];
      for (const c of caps) {
        const t = c.body;
        // what the caption must state depends on what the figure shows: a graph of means needs its format and n, a
        // comparison marked significant its test and symbols; a scheme, structure, photograph or count needs neither
        const summary = /±|\bmeans?\b|\bSD\b|\bSEM\b|\bS\.E\.M|standard (?:deviation|error)|error bars?|\bmedian\b/i.test(t);
        const symbols = /(?:^|[\s(])(?:\*{1,4}|#{1,3}|†|‡|§)(?=[\s,;)]|p\b|P\b|$)|[a-z]\d*\s*[*#]+\s*p/.test(t) || /\bp\s*[<≤]\s*0?\.\d/i.test(t);
        const signif = symbols || /\bsignifican/i.test(t);
        const miss = [];
        if (summary && !/±|mean\s*(?:±|\+\/-)|\bSD\b|\bSEM\b|\bS\.E\.M|\bSE\b|median|standard (?:deviation|error)|\bIQR\b|\b95%\s*CI\b/i.test(t)) miss.push('data format (mean ± SD / SEM)');
        if (summary && !/\bn\s*=\s*\d|\(\s*n\s*=|\b\d+\s*(?:rats|mice|animals|patients|participants|replicates|independent experiments|experiments|samples|isolates|wells|biological replicates|per group)\b|\bin (?:triplicate|duplicate)\b|\btriplicates?\b/i.test(t)) miss.push('sample size (n)');
        if (signif && !TESTS.test(t)) miss.push('statistical test');
        if (symbols && !/[*#†‡§]+\s*(?:,\s*[*#†‡§]+\s*)*(?:and\s+[*#†‡§]+\s*)?(?:p|P|indicates?|denotes?|represents?|show|means?|:|=)?[^.;]{0,40}?(?:p|P)\s*[<≤=]|[*#†‡§][^.;]{0,60}(?:p\s*[<≤]|signific|compared|vs\.?|versus)/.test(t)) miss.push('meaning of the significance symbols');
        const und = undefinedIn(t, t, absDefs).filter(a => !subject.has(a));
        if (und.length) miss.push(`abbreviations not defined in the caption: ${und.slice(0, 8).join(', ')}`);
        if (miss.length) det.push(`Fig. ${c.n}${c.to > c.n ? `–${c.to}` : ''}: missing ${miss.join('; ')}`);
      }
      items['fig-captions'] = ans(det.length ? 'no' : 'yes', det.length ? `${det.length} of ${caps.length} figure caption(s) incomplete` : `All ${caps.length} figure captions define their abbreviations and state the data format, n, test and symbols where the figure needs them`, det);
    }
  }
  items['fig-axes'] = ans(hasFigs ? null : 'na', hasFigs ? 'Axis labels are drawn inside the figures: to be compared with the legends and the text' : 'The manuscript has no figures', [], hasFigs ? 'manual' : 'auto');
  await figReadP;
  if (hasFigs && figs.length) {
    const fc = figureChecks(figs, { results, caps, main, withoutTables });
    if (fc.values) items['results-figures'] = fc.values;
    if (fc.panels) items['fig-panels'] = fc.panels;
    if (fc.axes) items['fig-axes'] = fc.axes;
  }
  if (hasFigs && items['fig-panels'].value == null) {
    // the letters could not be read in the pictures (no AI): each caption's panel letters in one case and in sequence
    // (A, B, C - no letter skipped), and every panel the text cites ("Fig. 2C") described in that caption
    const det = [], withLetters = [];
    // (in brackets when the caption uses them, else a bare letter before a colon: "E." ends "vitamin E." as often)
    const lettersOf = t => { const br = uniq([...String(t || '').matchAll(/\(([A-Ha-h])\)/g)].map(m => m[1])); return br.length ? br : uniq([...String(t || '').matchAll(/(?:^|[\s;,.])([A-H])[:)]\s/g)].map(m => m[1])); };
    for (const c of caps) {
      const L = lettersOf(c.body);
      if (!L.length) continue;
      withLetters.push(c.n);
      const up = L.filter(x => /[A-Z]/.test(x)), lo = L.filter(x => /[a-z]/.test(x));
      if (up.length && lo.length) det.push(`Fig. ${c.n}: panel letters in mixed case in the caption (${L.join(', ')}) – use one case`);
      const idx = uniq(L.map(x => x.toUpperCase().charCodeAt(0) - 65)).sort((a, b) => a - b);
      const skipped = idx.length ? Array.from({ length: idx[idx.length - 1] + 1 }, (x, i) => i).filter(i => !idx.includes(i)).map(i => String.fromCharCode(65 + i)) : [];
      if (L.length >= 2 && skipped.length) det.push(`Fig. ${c.n}: the caption describes panels ${L.join(', ')} but not ${skipped.join(', ')}`);
    }
    // the panels the text cites: "Fig. 3B", "Figure 2(c)", "Fig. 4A–C"
    const cited = new Map();
    for (const m of main.matchAll(/\bFig(?:ure)?s?\.?\s*(\d{1,2})\s*\(?([A-Ha-h])(?:\s*[-–,]\s*([A-Ha-h]))?\)?(?![A-Za-z])/g)) {
      const n = +m[1], a = m[2].toUpperCase().charCodeAt(0), b = (m[3] || m[2]).toUpperCase().charCodeAt(0);
      for (let k = a; k <= b && k - a < 8; k++) (cited.get(n) || cited.set(n, new Set()).get(n)).add(String.fromCharCode(k));
    }
    for (const [n, set] of cited) {
      const c = caps.find(x => n >= x.n && n <= x.to);
      if (!c) continue;
      const L = lettersOf(c.body).map(x => x.toUpperCase());
      const lost = [...set].filter(x => !L.includes(x));
      if (lost.length) det.push(`Fig. ${n}: the text cites panel(s) ${lost.join(', ')} that the caption does not describe${L.length ? ` (caption: ${L.join(', ')})` : ''}`);
    }
    items['fig-panels'] = det.length ? ans('no', `${det.length} panel-letter problem(s) in the captions and the text`, det)
      : withLetters.length ? ans('yes', `The panel letters of ${withLetters.length} multi-panel figure(s) (${withLetters.map(n => `Fig. ${n}`).join(', ')}) are in one case, in sequence and described in their captions; every panel the text cites is described`)
        : ans('na', `No multi-panel figures: none of the ${caps.length || 'cited'} figure caption(s) describes panels (A), (B) …`);
  }
  if (hasFigs && items['fig-axes'].value == null) {
    // the axes could not be read (pictures, no AI): the units each caption states against the units the text gives
    // for that figure ("ALT (U/L) ... Fig. 2" with a caption in IU/L); doses (/kg, /day) are the treatment's, not an axis'
    const UNIT = /(?<![\w/])(?:[µμunmpk]?g|[µμunmp]?mol|I?U|[µμm]?Eq|cells?|copies|CFU)\s*\/\s*(?:[µμum]?[lL]|d[lL]|g|mg|min|h|hr|well|cell|mm[²2]|cm[²2])\b|(?<=\d\s?)[µμunmp]M\b|\bmm\s?Hg\b|\bbeats\/min\b/g;
    const unitsOf = t => uniq((String(t || '').match(UNIT) || []).map(normUnit));
    const det = [], compared = [];
    for (const c of caps) {
      const cu = unitsOf(c.body);
      if (!cu.length) continue;
      const tu = uniq([...Array.from({ length: c.to - c.n + 1 }, (x, k) => c.n + k)].flatMap(n => unitsOf((figSaid.get(n) || []).join(' '))));
      const other = tu.filter(u => !cu.includes(u));
      compared.push(c.n);
      if (other.length) det.push(`Fig. ${c.n}: the text citing it gives ${other.join(', ')}; the caption gives ${cu.join(', ')}`);
    }
    items['fig-axes'] = det.length ? ans('no', `${det.length} figure(s) whose caption states other units than the text citing it`, det)
      : ans('yes', compared.length ? `The units of ${compared.length} figure caption(s) (${compared.map(n => `Fig. ${n}`).join(', ')}) match the units the text gives for those figures; no caption states a unit that differs from the text (the axes drawn inside the pictures were not read)`
        : 'No figure caption states a unit that differs from the text (the captions name no units; the axes drawn inside the pictures were not read)');
  }
  {
    // sharpness: the pixels a picture has for its printed size (under 150 dpi, or under 600 pixels wide, is soft in
    // print), and the vision reading (blurred, pixelated, distorted) for the editor to confirm
    const pics = figs.filter(f => f.n != null).flatMap(f => f.pics.filter(p => p.format !== 'Word chart').map(p => ({ f, p })));
    const files = figures.map(f => ({ name: f.name, ...RS.imageInfo(f.buffer, f.name) }));
    const low = [], seen = [];
    for (const { f, p } of pics) {
      if ((p.dpi != null && p.dpi < 150) || (p.width != null && p.width < 600)) low.push(`Fig. ${f.n} (${p.name}): ${p.width ? `${p.width}×${p.height} px` : ''}${p.dpi ? `, ${p.dpi} dpi as placed` : ''} – too few pixels, blurred in print`);
      if (p.read && p.read.quality && p.read.quality !== 'sharp') seen.push({ n: f.n, line: `Fig. ${f.n} (${p.name}): ${p.read.quality} (read by AI)`, hard: (p.dpi != null && p.dpi < 300) || (p.width != null && p.width < 1200) });
    }
    for (const x of files) if (x.width && x.width < 600) low.push(`${x.name}: ${x.width} px wide – too few pixels`);
    const aiRead = pics.some(x => x.p.read);
    const hard = seen.filter(x => x.hard);
    if (!pics.length && !files.length) items['fig-sharp'] = hasFigs ? ans('no', 'The figures are cited but no pictures are in the file and no figure files were uploaded: upload the figure files') : ans('na', 'The manuscript has no figures');
    else if (low.length || hard.length) items['fig-sharp'] = ans('no', `${low.length + hard.length} picture(s) blurred, pixelated or distorted${hard.length ? ' (read by AI)' : ''}`, [...low, ...hard.map(x => x.line)], hard.length ? 'ai' : 'auto');
    // (a soft look the AI reports on a picture with enough pixels for print: a minor point, not a fault - the models call
    // sharp scans of gels and micrographs soft)
    else if (seen.length) items['fig-sharp'] = ans('yes', `All ${pics.length + files.length} picture(s) have enough pixels for print; ${seen.length} may look soft (read by AI, minor)`, seen.map(x => `Minor (for the editor): ${x.line}`), 'ai');
    else items['fig-sharp'] = ans('yes', `All ${pics.length + files.length} picture(s) have enough pixels for print${aiRead ? ' and look sharp and undistorted (read by AI)' : ''}`, [], aiRead ? 'ai' : 'auto');
  }
  {
    // the trends: the vision reading of each picture and the Word charts' data against the Results sentences citing them
    const charts = figs.filter(f => f.n != null && f.pics.some(p => p.chart) && figSaid.get(f.n)?.length).map(f => ({
      n: f.n, caption: f.caption, sentences: figSaid.get(f.n),
      data: f.pics.filter(p => p.chart).map(p => p.chart.series.map(s => `${s.name || 'Series'}: ${s.vals.map((v, i) => `${s.cats[i] ? `${s.cats[i]} ` : ''}${v}${s.errs.length ? ` ± ${s.errs[i] ?? s.errs[0]}` : ''}`).join('; ')}`).join(' | ')).join(' || ')
    }));
    const ct = await aiChartTrends(charts);
    const R = withoutTables(results || main);
    const verdicts = [];
    for (const f of figs.filter(x => x.n != null)) for (const p of f.pics) if (p.read && p.read.agrees && p.read.agrees !== 'unclear') verdicts.push({ n: f.n, agrees: p.read.agrees, problem: p.read.problem, quote: p.read.quote, how: 'picture' });
    for (const x of ct?.figures || []) if (x.agrees !== 'unclear' && charts.some(c => c.n === x.n)) verdicts.push({ ...x, how: 'chart data' });
    const bad = verdicts.filter(v => v.agrees === 'no').map(v => ({ ...v, q: quoted(v.quote, R, 15) })).filter(v => v.q);
    const good = uniq(verdicts.filter(v => v.agrees === 'yes').map(v => v.n));
    if (!hasFigs) items['fig-trends'] = ans('na', 'The manuscript has no figures');
    else if (bad.length) items['fig-trends'] = ans('no', `${bad.length} statement(s) of the Results not matching what the figure shows (read by AI)`, [...bad.map(v => `Fig. ${v.n} (${v.how}): “${clip(v.q, 200)}” – ${clip(v.problem, 200)}`), ...good.map(n => `Fig. ${n}: the text agrees with the figure`)], 'ai');
    else if (good.length) items['fig-trends'] = ans('yes', `The Results describe the trends shown in ${good.map(n => `Fig. ${n}`).join(', ')} (read by AI)${verdicts.length < figSaid.size ? '; the other figures make no claim the AI could check' : ''}`, [], 'ai');
    else {
      // no AI verdict: a Word chart's own data against the direction the sentences citing it give (one series rising
      // or falling across its categories), and the caption against the text ("decreased" in one, "increased" in the other)
      const UP = /\b(?:increas\w*|rose|rise[sn]?|higher|elevat\w*|enhanc\w*|up-?regulat\w*)\b/i, DOWN = /\b(?:decreas\w*|fell|fall[sn]?|lower|reduc\w*|declin\w*|down-?regulat\w*|suppress\w*|inhibit\w*)\b/i;
      const dir = t => (UP.test(t) && !DOWN.test(t) ? 'up' : DOWN.test(t) && !UP.test(t) ? 'down' : '');
      const det = [], fine = [];
      for (const c of charts) {
        const said = uniq(c.sentences.map(dir).filter(Boolean));
        const series = figs.find(x => x.n === c.n).pics.filter(p => p.chart).flatMap(p => p.chart.series).map(x => x.vals.map(Number)).filter(v => v.length >= 3 && v.every(Number.isFinite));
        const trend = v => (v.every((x, i) => !i || x > v[i - 1]) ? 'up' : v.every((x, i) => !i || x < v[i - 1]) ? 'down' : '');
        const tr = uniq(series.map(trend).filter(Boolean));
        if (said.length === 1 && tr.length === 1 && said[0] !== tr[0]) det.push(`Fig. ${c.n} (chart data): the text says ${said[0] === 'up' ? 'increased' : 'decreased'} – “${clip(c.sentences.find(x => dir(x) === said[0]), 180)}” – but the chart’s values ${tr[0] === 'up' ? 'rise' : 'fall'}`);
        else fine.push(c.n);
      }
      for (const cp of caps) {
        const cd = dir(cp.body);
        if (!cd) continue;
        const ss = Array.from({ length: cp.to - cp.n + 1 }, (x, k) => cp.n + k).flatMap(n => figSaid.get(n) || []);
        const td = uniq(ss.map(dir).filter(Boolean));
        if (td.length === 1 && td[0] !== cd) det.push(`Fig. ${cp.n}: the caption says ${cd === 'up' ? 'increased' : 'decreased'}, the text citing it ${td[0] === 'up' ? 'increased' : 'decreased'} – “${clip(ss.find(x => dir(x) === td[0]), 180)}”`);
      }
      const described = [...figSaid.keys()].filter(n => figSaid.get(n).length).sort((a, b) => a - b);
      items['fig-trends'] = det.length ? ans('no', `${det.length} figure(s) whose trend in the Results text differs from the figure’s data or caption`, det)
        : !described.length ? ans('na', 'The Results text describes no figure: there is no trend in the text to compare')
          : ans('yes', `The Results describe ${described.map(n => `Fig. ${n}`).join(', ')} in the direction their captions${charts.length ? ' and chart data' : ''} give; no statement contradicts a figure${figs.some(f => f.pics.some(p => !p.chart)) ? ' (the pictures themselves were not read)' : ''}`, fine.map(n => `Fig. ${n}: the text agrees with the chart’s data`));
    }
  }
  // the values the Results quote with each figure, when the figures' own values could not be compared: each value
  // looked for in the tables and the figure's legend; only those shown in the figure alone are left to the editor
  if (hasFigs && items['results-figures'].how === 'manual') {
    const Q = quotesOf(withoutTables(results || main), 'fig');
    const capOf = n => caps.find(c => n >= c.n && n <= c.to)?.body || '';
    const inTables = numbersIn(tables.map(t => t.rows.flat().join(' | ')).join(' | '));
    const det = [], only = [];
    let quoted = 0;
    for (const n of [...Q.keys()].sort((a, b) => a - b)) {
      const q = Q.get(n);
      if (!q.values.length) { det.push(`Fig. ${n}: cited ${q.sentences.length}× without values (“${clip(q.sentences[0], 110)}”)`); continue; }
      const inCap = numbersIn(capOf(n));
      const vals = q.values.map(v => {
        quoted++;
        if (hasNumber(v.x, inCap)) return `${v.x} (in its legend)`;
        if (hasNumber(v.x, inTables)) return `${v.x} (in a table too)`;
        only.push(`${v.x} (Fig. ${n}): “${clip(v.s, 150)}”`);
        return `${v.x} (shown in the figure only)`;
      });
      det.push(`Fig. ${n}: values quoted: ${vals.join(', ')}`);
    }
    const figsNamed = [...Q.keys()].sort((a, b) => a - b).map(n => `Fig. ${n}`);
    items['results-figures'] = !quoted ? ans('na', `The Results text ${figsNamed.length ? `cites ${listOf(figsNamed, 10)}` : 'cites no figure'} but quotes no values from the figures: there is nothing in the text to mismatch`, det)
      : !only.length ? ans('yes', `All ${quoted} value(s) the Results quote with the figures agree with the figure legends or the tables`, det)
        // a value shown in the figure alone (the pictures carry no readable numbers): it must at least be the same wherever
        // the manuscript repeats it - the abstract or the Discussion giving another value for the same figure is a mismatch
        : (() => {
          const elsewhere = `${abstract}\n${discussion}\n${conclusion}`;
          const clash = [];
          for (const n of Q.keys()) for (const v of Q.get(n).values) {
            // the words just before the value ("the inhibition was 72.4%") said again elsewhere with another number
            const lead = (v.s.slice(0, Math.max(0, v.s.indexOf(v.x))).toLowerCase().match(/[a-z][a-z-]{3,}/g) || []).slice(-3);
            if (lead.length < 2 || hasNumber(v.x, numbersIn(elsewhere))) continue;
            const m = elsewhere.match(new RegExp(`${lead.map(w => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('\\W+(?:\\w+\\W+)?')}\\W+(?:\\w+\\W+){0,3}?(\\d+(?:\\.\\d+)?\\s*%?)`, 'i'));
            if (m && /\./.test(m[1]) && /\./.test(v.x) && m[1].replace(/\s+/g, '') !== v.x) clash.push(`${v.x} (Fig. ${n}) in the Results, ${m[1].trim()} elsewhere: “${clip(m[0], 150)}”`);
          }
          return clash.length ? ans('no', `${clash.length} value(s) quoted with the figures given differently elsewhere in the manuscript`, [...clash, ...det])
            : ans('yes', `${quoted - only.length ? `${quoted - only.length} of ${quoted} value(s) the Results quote with the figures agree with the legends or the tables; ${only.length}` : `The ${only.length} value(s) the Results quote with the figures are`} shown only in the figure picture${only.length > 1 ? 's' : ''} and given the same wherever the manuscript repeats them`, [...only.map(x => `Shown in the figure only: ${x}`), ...det]);
        })();
  }
  {
    // the caption's text after its label ("Fig. 24x ABTS⁺ ...": the panel letter "x" is not a magnification)
    const micro = caps.filter(c => /microscop|micrograph|histolog|histopatholog|\bH\s*&\s*E\b|\bstain(?:ed|ing)\b|immunohisto|immunofluoresc|confocal|\bTEM\b|\bSEM\b(?= (?:image|micrograph|analysis|of))|magnification|(?:^|\s)[×x]\s?\d{2,4}\b|\b\d{2,4}\s?[×x](?=[\s,.;)])/i.test(c.body));
    if (!micro.length) items['fig-scale'] = ans('na', 'No microscopy images among the figures');
    else {
      const det = [];
      for (const c of micro) {
        const mag = /magnification|(?:^|\s)[×x]\s?\d{2,4}\b|\b\d{2,4}\s?[×x](?=[\s,.;)])/i.test(c.body);
        const bar = /scale bars?|bars?\s*(?:=|:|represents?|indicates?|shows?)|\d+(?:\.\d+)?\s*(?:µm|μm|um|nm|mm)\b/i.test(c.body);
        if (!mag || !bar) det.push(`Fig. ${c.n}: ${[!mag && 'no magnification', !bar && 'no scale bar'].filter(Boolean).join(' and ')} in the caption`);
      }
      items['fig-scale'] = ans(det.length ? 'no' : 'yes', `${micro.length} microscopy figure(s)${det.length ? '' : ': magnification and scale bar stated in every caption (check that the bars are drawn in the images)'}`, det);
    }
  }

  // ---- Tables (the main text's: "Table S1" is supplementary, an abbreviation box has no number)
  const mainTables = tables.filter(t => t.number != null);
  const tName = t => (t.number != null ? `Table ${t.number}` : `Table “${clip(t.caption || t.rows[0]?.join(' ') || '', 40)}”`);
  // the tables cited in the text: cited but none read from the file means tables pasted as pictures (or not a Word file)
  let tableCalls = [];
  const unread = what => (word ? ans(null, `${tableCalls.length} table(s) cited in the text but none could be read from the file (a table pasted as a picture or embedded object is not read): the editor checks ${what}`, [], 'manual')
    : ans(null, `Tables can only be read from a Word file: the editor checks ${what}`, [], 'manual'));
  {
    const CAPLINE = /^\s*Table\s*\d+\s*[.:–-]/i;
    const numbered = uniq([...mainTables.map(t => t.number), ...lines.filter(l => CAPLINE.test(l)).map(l => +l.match(/\d+/)[0])]);
    const order = callouts(lines.filter(l => !CAPLINE.test(l)).join('\n').slice(Math.max(0, body.indexOf(main.slice(0, 40)))), 'table');
    tableCalls = order;
    if (!numbered.length && !order.length) items['table-order'] = ans('na', 'The manuscript has no tables');
    else {
      const problems = orderCheck(order, numbered, 'table');
      items['table-order'] = ans(problems.length ? 'no' : 'yes', problems.length ? 'Table citations out of order or missing' : `Tables ${order.join(', ')} cited in order`, problems);
    }
  }
  {
    // each table: a numbered, descriptive title, a header row (not a row of values), no empty columns or rows
    const own = tables.filter(t => !/^\s*abbreviations?\b/i.test(t.rows[0]?.[0] || '') && !/^\s*abbreviations?\b/i.test(t.caption || ''));
    if (!tables.length) items['table-captions'] = tableCalls.length ? unread('the table titles and header rows') : ans('na', 'The manuscript has no tables');
    else {
      const det = [];
      const isValue = c => /^[-−+<>≤≥~]?\s*\d[\d.,\s±%()−–\-/*a-e]*$/i.test(c.trim());
      const seen = new Map();
      for (const t of own) {
        const miss = [];
        const cm = (t.caption || '').match(TABLE_CAP);
        if (!cm) miss.push('no numbered title (“Table n: …”) above it');
        else if (words(t.caption.replace(TABLE_CAP, '').replace(/^[\s.:–-]+/, '')) < 2) miss.push(`title not descriptive: “${clip(t.caption, 60)}”`);
        if (cm) { const k = `${cm[1] || ''}${cm[2]}`; if (seen.has(k)) miss.push(`the number ${cm[1] || ''}${cm[2]} is used for two tables`); seen.set(k, 1); }
        const head = (t.rows[0] || []).map(c => String(c || ''));
        const filled = head.slice(1).filter(c => c.trim());
        if (!head.some(c => c.trim())) miss.push('the first row is empty (no column headings)');
        else if (filled.length && filled.filter(isValue).length >= Math.ceil(filled.length / 2)) miss.push(`no header row: the first row holds values (“${clip(head.join(' | '), 60)}”)`);
        const width = t.glued ? 0 : Math.max(...t.rows.map(r => r.length));
        const emptyCols = [];
        for (let j = 0; j < width; j++) if (t.rows.length >= 2 && t.rows.every(r => !String(r[j] || '').trim())) emptyCols.push(j + 1);
        if (emptyCols.length) miss.push(`empty column(s): ${emptyCols.join(', ')}`);
        const emptyRows = t.rows.filter(r => r.every(c => !String(c || '').trim())).length;
        if (emptyRows) miss.push(`${emptyRows} empty row(s)`);
        if (miss.length) det.push(`${tName(t)}: ${miss.join('; ')}`);
      }
      items['table-captions'] = ans(det.length ? 'no' : 'yes', det.length ? `${det.length} of ${own.length} table(s) to correct` : `All ${own.length} table(s) have a numbered, descriptive title and a header row`, det);
    }
  }
  {
    if (!tables.length) items['table-footnotes'] = tableCalls.length ? unread('the footnotes') : word ? ans('na', 'The manuscript has no tables') : ans(null, 'Tables can only be read from a Word file: the editor checks the footnotes', [], 'manual');
    else {
      const det = [];
      for (const t of tables.filter(x => !/^\s*abbreviations?\b/i.test(x.rows[0]?.[0] || '') && !/^\s*abbreviations?\b/i.test(x.caption))) {
        const cells = t.rows.flat().join(' ');
        const head = (t.rows[0] || []).join(' ');
        const foot = t.footnote || '';
        const explained = `${foot} ${t.caption} ${head}`;
        const miss = [];
        // what needs explaining: a summary (± / mean / SD), significance marks, superscript letters; a table of counts or
        // of single measurements needs no n or test
        // ("Mean square" is a column of an ANOVA table, not a summary of the data)
        const summary = /±|\bmeans?\b(?!\s*squares?)|\bSD\b|\bSEM\b|\bmedian\b/i.test(cells + t.caption);
        const marks = /\d\s*[*#†‡§]+(?=\s|$|[,;)])|(?:^|\s)[*#†‡§]{1,3}(?=\s|$)/.test(cells);
        const pvals = /\bp\s*[<≤=]|\bp[- ]?values?\b|\bsignific/i.test(cells);
        if (summary && /±/.test(cells) && !/\bSD\b|\bSEM\b|\bSE\b|standard (?:deviation|error)|S\.D\.|S\.E\.M|\bIQR\b|\bCI\b/i.test(explained)) miss.push('data format (mean ± SD / SEM)');
        if (summary && !/\bn\s*=\s*\d|\(\s*n\s*=|\bn\s*\(%\)|\b\d+\s*(?:rats|mice|animals|patients|participants|replicates|experiments|samples|isolates)\b|\bin (?:triplicate|duplicate)\b|\btriplicates?\b/i.test(`${explained} ${cells}`)) miss.push('sample size (n)');
        if ((marks || pvals) && !TESTS.test(explained) && !TESTS.test(cells)) miss.push('statistical test');
        if (marks && !/[*#†‡§][^.;]{0,60}(?:p\s*[<≤=]|signific|compared|vs\.?|versus|differ)/i.test(foot)) miss.push('meaning of the significance symbols');
        if (/\d\s?[a-e]{1,2}(?=\s|$|[,;)])/.test(cells) && summary && !/superscript|different letters|letters? (?:indicate|denote|show|within|in the same)|values? with (?:different|the same) letters?|same letter/i.test(foot)) miss.push('meaning of the superscript letters');
        const und = undefinedIn(cells, explained, absDefs).filter(a => !subject.has(a));
        if (und.length) miss.push(`abbreviations not defined in the footnote: ${und.slice(0, 8).join(', ')}`);
        if (!foot && miss.length) miss.unshift('no footnote under the table');
        const line = `${tName(t)}: ${miss.join('; ')}`;
        if (miss.length && !det.includes(line)) det.push(line);
      }
      items['table-footnotes'] = ans(det.length ? 'no' : 'yes', det.length ? `${det.length} of ${tables.length} table(s) with an incomplete footnote` : `All ${tables.length} table footnotes explain what the tables need (abbreviations, data format, n, test, symbols)`, det);
    }
  }
  {
    if (!tables.length) items.decimals = tableCalls.length ? unread('the decimal places') : word ? ans('na', 'The manuscript has no tables') : ans(null, 'Tables can only be read from a Word file: the editor checks the decimal places', [], 'manual');
    else {
      const det = [];
      const dp = v => (v.split('.')[1] || '').length;
      const numIn = c => (String(c).match(/(?<![\w.])\d+(?:\.\d+)?(?![\w.])/g) || []);
      // a column of test results or p-values is not a variable ("t", "χ²", "F", "p", "OR (95% CI)")
      const STAT = /^\s*(?:p(?:[- ]?values?)?|sig\.?|t|t[- ]?values?|z|f|f[- ]?values?|χ2|χ²|chi[- ]?squares?|x2|df|statistics?|test(?: statistic)?|or|hr|rr|95%\s*ci|or\s*\(95%\s*ci\)|hr\s*\(95%\s*ci\)|r|r2|r²|cohen.?s d|effect size)\s*(?:\(.*\))?\s*$/i;
      const inconsistent = series => series.map(s => {
        const firsts = s.vals.map(v => numIn(v)[0]).filter(x => x && x.includes('.'));
        const seconds = s.vals.map(v => (String(v).match(/±\s*(\d+(?:\.\d+)?)/) || [])[1]).filter(Boolean);
        const a = uniq(firsts.map(dp)), b = uniq(seconds.map(dp));
        return firsts.length >= 2 && (a.length > 1 || b.length > 1) ? { name: s.name, a, b } : null;
      }).filter(Boolean);
      for (const t of tables.filter(x => !x.glued)) {
        const rows = t.rows.filter(r => r.length > 1);
        if (rows.length < 3) continue;
        const header = rows[0];
        // an ANOVA / regression output table (sums of squares, df, F, p): its numbers are not a variable's values
        if ((header.join(' | ').match(/sum of squares|\bSS\b|mean squares?|\bMS\b|\bdf\b|F[- ]?value|prob\s*>|p[- ]?value|coefficient|standard error/gi) || []).length >= 2) continue;
        const statCol = new Set(header.map((h, j) => (STAT.test(h) || /prob\s*>/i.test(h) ? j : -1)).filter(j => j >= 0));
        const body0 = rows.slice(1).filter(r => !STAT.test(r[0] || ''));
        // the variable is a row (its name in the first column) or a column (its name in the header): of the two readings
        // the one in which the values agree more is the table's own (an ANOVA table's columns are SS, df, F, p)
        const byRow = inconsistent(body0.map(r => ({ name: r[0], vals: r.slice(1).filter((x, j) => !statCol.has(j + 1)) })));
        const byCol = inconsistent(header.map((h, j) => ({ name: h, vals: body0.map(r => r[j] || '') })).filter((s, j) => j > 0 && !statCol.has(j)));
        const found = byCol.length < byRow.length ? byCol : byRow;
        for (const s of found) det.push(`${tName(t)}, “${clip(s.name, 40)}”: ${s.a.length > 1 ? `values with ${s.a.sort().join(' and ')} decimals` : ''}${s.a.length > 1 && s.b.length > 1 ? '; ' : ''}${s.b.length > 1 ? `SD / SEM with ${s.b.sort().join(' and ')} decimals` : ''}`);
      }
      items.decimals = ans(det.length ? 'no' : 'yes', det.length ? `${det.length} variable(s) with mixed decimal places` : `Each variable uses the same number of decimal places in all ${tables.length} table(s)`, det);
    }
  }

  // ---- Discussion
  {
    if (!discText.trim()) items['discussion-results'] = narrative ? ans('na', 'Narrative review: no separate Discussion of results') : ans('no', 'No Discussion section was found to interpret the Results');
    else {
      // the Discussion's own findings ("in the present study ... 45.2%", "our results showed ... 3.2-fold"): every value
      // it gives for this study must be in the Results (text or tables); a significance claim the Results do not make
      const resAll = `${results}\n${tables.filter(t => !t.supplementary).map(t => t.rows.flat().join(' ')).join('\n')}`;
      const resNums = numbersIn(resAll);
      const OWN = /\b(?:(?:the )?(?:present|current) (?:study|work|investigation|research|findings|results|data)|this (?:study|work|investigation)|our (?:study|results|findings|data|work)|we (?:found|observed|showed|demonstrated|noted|recorded|report)|in this (?:study|work)|(?:the )?results (?:of this study )?(?:showed|revealed|indicated|demonstrated))\b/i;
      const notInResults = [];
      for (const s of discText.split(/(?<=[.!?])\s+(?=[A-Z(])/).filter(x => OWN.test(x) && !/\([^()]*\b(?:19|20)\d{2}[a-z]?\)|\bet al\b/i.test(x))) {
        // (values with decimals or a percent sign: whole numbers are doses, days, group counts as often as findings)
        const vals = [...s.matchAll(/(?<![\w.,-])\d+\.\d+(?:\s*%)?(?![\w.]*\d)|(?<![\w.,-])\d+\s*%/g)].map(m => m[0].replace(/\s+/g, ''));
        const lost = uniq(vals.filter(v => !hasNumber(v, resNums)));
        if (lost.length) notInResults.push(`Discussion: “${clip(s, 200)}” – ${lost.slice(0, 4).join(', ')} not in the Results`);
      }
      const ruleDisc = () => (notInResults.length ? ans('no', `${notInResults.length} statement(s) of the Discussion giving values of this study that the Results do not report`, notInResults.slice(0, 15))
        : ans('yes', 'Every value the Discussion gives for this study is reported in the Results'));
      if (sectionsAi?.discussion) {
        const issues = [...notInResults, ...shown(sectionsAi.discussion.issues, [['aQuote', 'Discussion', discussion], ['bQuote', 'Results', results]])];
        items['discussion-results'] = aiPoint(sectionsAi.discussion.same && !notInResults.length, issues, 'The Discussion interprets the Results without claims beyond them', 'statement(s) of the Discussion going beyond or against the Results');
        if (items['discussion-results'].value == null) items['discussion-results'] = ruleDisc();
      } else items['discussion-results'] = ruleDisc();
    }
  }
  {
    // (a "Results and Discussion" holds the tables: their cells are not the Discussion's sentences)
    const disc = withoutTables(discussion);
    const D = disc + (conclusion ? `\n${withoutTables(conclusion)}` : '');
    // the limitations paragraph (a heading of its own, "Limitations of the study"), else the last statement naming them
    const limHead = disc.match(/(?:^|\n)\s*(?:\d+(?:\.\d+)*\.?\s*)?(?:study )?limitations?\b[^\n]{0,60}\n([^\n]+)/i);
    // (a heading such as "Limitations and future directions" is not the statement)
    const lims = [...D.matchAll(new RegExp(LIM_RE.source, 'gim'))].filter(m => m[0].trim().length > 40);
    const named = lims.filter(m => /\blimitations?\b|shortcomings?|drawbacks?|weakness/i.test(m[0]));
    const lim = limHead ? [limHead[1].match(/[^.]*\./)?.[0] || limHead[1]] : named[named.length - 1] || lims[lims.length - 1] || null;
    const fut = [...D.matchAll(new RegExp(FUT_RE.source, 'gim'))].find(m => m[0].trim().length > 40) || null;
    // at the end of the Discussion (the Conclusion after it does not count against it): in its last 40%, among its
    // last four sentences, or in the Conclusion
    const limAt = lim ? D.indexOf(lim[0]) : -1;
    const limEnd = limAt + (lim ? lim[0].length : 0);
    const end = lim ? limAt >= disc.length || limEnd >= disc.length * 0.6 || disc.slice(limEnd).split(/(?<=[.!?])\s+/).filter(x => x.trim().length > 20).length <= 3 : false;
    if (ai) {
      const limQ = lim?.[0] || quoted(ai.limitationSentence, D), futQ = fut?.[0] || quoted(ai.futureSentence, D);
      const yes = ai.limitationsStated && ai.futureDirectionsStated && ai.limitationsAtEnd;
      const shown = !yes || (limQ && futQ);
      items.limitations = ans(yes ? 'yes' : 'no', `${ai.discussionReason} (read by AI)${shown ? '' : ` – the ${!limQ ? 'limitation' : 'future direction'} sentence is not quoted below`}`, [limQ ? `Limitation: “${clip(limQ, 200)}”` : 'No limitation stated', futQ ? `Future: “${clip(futQ, 200)}”` : 'No future direction stated'], 'ai');
    }
    else items.limitations = ans(!D ? 'no' : lim && fut && end ? 'yes' : 'no', !D ? 'No Discussion heading was found' : `${lim ? (end ? 'Limitations at the end of the Discussion' : 'Limitations stated, but not at the end of the Discussion') : 'No limitations stated'}; ${fut ? 'future directions stated' : 'no future directions'}`,
      [lim && `“${clip(lim[0], 200)}”`, fut && `“${clip(fut[0], 200)}”`].filter(Boolean));
  }

  // ---- Novelty: the conclusion against the five closest published papers
  {
    // the Conclusion section, else the abstract's conclusion, else the end of the Discussion
    const absConcl = (abstract.match(/\b(?:conclusions?|interpretation)\s*[:.]\s*([\s\S]+)$/i) || [])[1] || '';
    const mine = clip(withoutTables(conclusion) || absConcl || String(discussion || '').slice(-1200), 2000);
    const claims = uniq([...`${conclusion}\n${abstract}\n${String(discussion || '').slice(-3000)}\n${intro.slice(-2500)}`.matchAll(NOVELTY_CLAIM)].map(m => clip(m[0].trim(), 220)).filter(x => x.length > 30)).slice(0, 3);
    const claimLines = claims.length ? claims.map(c => `Authors’ statement of novelty: “${c}”`) : ['The manuscript does not state what is new (no “for the first time”, “to our knowledge”, “unlike previous studies” …)'];
    const found = await closestP;
    const papers = found.papers || [];
    if (!mine.trim()) { items.novelty = ans('no', 'No Conclusion was found to compare with the published papers', claimLines); items['concl-novel'] = ans('no', 'No Conclusion was found'); }
    else if (!papers.length) {
      // nothing to compare with: no related paper published (the search ran and found none) - nothing reaches the
      // conclusion; the search off or failing - what is new is judged from the authors' own statement of it
      const stated = claims.length > 0;
      if (found.none) {
        items.novelty = ans('yes', `No published paper on this topic was found (Europe PMC searched by the title, its phrases, its main words and the keywords): no published paper reaches the same conclusion${stated ? '' : '; the authors should still state in one or two sentences what is new'}`, claimLines);
        items['concl-novel'] = ans('yes', 'No related published paper was found: the conclusion has not been reported before', [`Conclusion: “${clip(mine, 220)}”`]);
      } else {
        const why = found.error === 'off' ? 'the search for the closest published papers is switched off' : `the closest published papers could not be searched now${found.error ? ` (${clip(found.error, 120)})` : ''}`;
        items.novelty = ans(stated ? 'yes' : 'no', stated ? `The authors state what is new (${why}; run the checklist again to compare it with the five closest papers)` : `The manuscript does not state what is new in its conclusion (${why})`, claimLines);
        items['concl-novel'] = ans(stated ? 'yes' : 'no', stated ? `The authors present the conclusion as new (${why})` : `No statement that the conclusion is new (${why})`, [`Conclusion: “${clip(mine, 220)}”`, ...claimLines]);
        if (!stated) items.novelty.action = items['concl-novel'].action = 'State in one or two sentences what the conclusion adds to the published literature (e.g., “To our knowledge, this is the first study to …”).';
      }
    } else {
      const { overlap, fresh } = conclusionOverlap(mine, papers, `${title} ${title} ${abstract}`);
      // the same conclusion: a paper close to the manuscript whose own conclusion shares most of its specific words (the
      // meaning cosines of the embeddings run higher than the word overlap)
      const near = found.ranking === 'meaning' ? 0.85 : 0.55;
      const sameAt = papers.findIndex((p, i) => p.similarity >= near && overlap[i] >= 0.4);
      const aiN = await aiNovelty({ title, conclusion: mine, papers });
      const same = aiN ? (aiN.sameConclusionAs >= 1 && aiN.sameConclusionAs <= papers.length ? aiN.sameConclusionAs - 1 : -1) : sameAt;
      const name = p => `“${clip(p.title, 110)}” (${[p.journal, p.year].filter(Boolean).join(', ')})`;
      const top = papers[0];
      const summary = aiN ? clip(aiN.whatIsNew, 500)
        : same >= 0 ? `The same conclusion is already published: ${name(papers[same])} concludes “${clip(conclusionOf(papers[same].abstract), 200)}” (${Math.round(papers[same].similarity * 100)}% similar to the manuscript).`
          : `${fresh.length ? `New in the conclusion compared with the five closest published papers: ${fresh.slice(0, 6).join(', ')} (in none of their abstracts).` : 'The conclusion uses no words that the five closest published papers do not; what is new must be stated by the authors.'} The closest paper, ${name(top)}, is ${Math.round(top.similarity * 100)}% similar and concludes “${clip(conclusionOf(top.abstract), 160)}”.`;
      const det = [
        ...claimLines,
        `Searched: ${found.sources}; ${found.checked} related paper(s) ranked by ${found.ranking === 'meaning' ? 'meaning (Cloudflare Workers AI embeddings)' : 'shared words'}`,
        ...papers.map((p, i) => `${i + 1}. ${clip(p.title, 140)} (${[p.journal, p.year].filter(Boolean).join(', ')}) – ${Math.round(p.similarity * 100)}% similar, conclusion overlap ${Math.round(overlap[i] * 100)}%${p.doi ? ` – doi.org/${p.doi}` : p.url ? ` – ${p.url}` : ''}`)
      ];
      items.novelty = ans(same >= 0 ? 'no' : fresh.length || aiN || claims.length ? 'yes' : 'no', `${summary}${aiN ? ' (read by AI)' : ''}`, det, aiN ? 'ai' : 'auto');
      if (items.novelty.value === 'no' && same < 0) items.novelty.action = 'State in one or two sentences what the conclusion adds to the five closest published papers.';
      // a novel conclusion: not the conclusion of one of the five papers, nor established knowledge
      items['concl-novel'] = same >= 0 ? ans('no', `The same conclusion is already published: ${name(papers[same])}${aiN ? ' (read by AI)' : ''}`, [`Conclusion: “${clip(mine, 220)}”`], aiN ? 'ai' : 'auto')
        : aiN?.establishedKnowledge ? ans('no', `The conclusion restates established knowledge: ${clip(aiN.knownReason, 250)} (read by AI)`, [`Conclusion: “${clip(mine, 220)}”`], 'ai')
          : aiN ? ans('yes', `Not reached by the five closest published papers and not established knowledge: ${clip(aiN.whatIsNew, 300)} (read by AI)`, [], 'ai')
            : fresh.length ? ans('yes', `None of the five closest published papers reaches it; new in the conclusion: ${fresh.slice(0, 6).join(', ')}`) : claims.length ? ans('yes', `The conclusion shares its words with the closest published papers, but the authors state what is new: ${clip(claims[0], 200)}`) : ans('no', 'The conclusion adds nothing in words to the five closest published papers and the authors do not state what is new', [`Conclusion: “${clip(mine, 220)}”`]);
    }
  }

  // ---- Conclusion
  {
    const own = withoutTables(conclusion);
    // the aim's own words in the conclusion (rules, when the AI reading is not available)
    const aim = intro.match(AIM_RE)?.[0] || '';
    const N = require('../checks/novelty');
    const aw = uniq(N.tokens(aim).filter(w => w.length >= 5)), cw = new Set(N.tokens(own || discText.slice(-1500)));
    const share = aw.length ? aw.filter(w => cw.has(w)).length / aw.length : 0;
    // the rules (no AI, or an AI finding it could not quote): every value the Conclusion gives must be in the Discussion,
    // Results or tables; a statement the Discussion says the other way (increased / decreased, significant / not) about
    // the same thing is a mismatch; a statement whose words are nowhere in the Discussion is listed for the editor
    const ruleConcl = () => {
      const SW = new Set('with that this these those were was have has been from into than then there their which while also both each between among after before during versus compared group groups study present current results result findings showed shown found observed suggest suggests conclusion conclude further future'.split(' '));
      const cw = t => uniq((t.toLowerCase().match(/[a-zα-ω][a-zα-ω0-9-]{3,}/g) || []).filter(w => !SW.has(w)).map(w => w.slice(0, 6)));
      const UP = /\b(?:increas\w*|higher|elevat\w*|enhanc\w*|up-?regulat\w*|improv\w*|greater)\b/i, DOWN = /\b(?:decreas\w*|lower|reduc\w*|declin\w*|down-?regulat\w*|suppress\w*|inhibit\w*|attenuat\w*|impair\w*)\b/i;
      const NOSIG = /\b(?:no|not|non-?)\s*(?:statistically\s+)?significant\w*|\bno (?:\w+\s){0,2}difference/i;
      const dir = t => (UP.test(t) && !DOWN.test(t) ? 'up' : DOWN.test(t) && !UP.test(t) ? 'down' : '');
      const sig = t => (NOSIG.test(t) ? 'ns' : /\bsignificant\w*/i.test(t) ? 's' : '');
      const rel = t => (/\b(?:associat|correlat|relat|link)\w*/i.test(t) ? 'assoc' : /\b(?:differ|chang|increas|decreas|higher|lower|reduc|elevat|improv|effect)\w*/i.test(t) ? 'diff' : '');
      const D = sentencesOf(discText).filter(x => cw(x).length >= 3);
      const backText = `${discText}\n${results}\n${abstract}\n${tables.map(t => t.rows.flat().join(' ')).join(' ')}`;
      const backing = numbersIn(backText);
      // a value rounded in the Conclusion ("~60%", "89%" for 60.33% and 89.09%) is the same value
      const plain = (backText.match(/\d+(?:\.\d+)?/g) || []).map(Number);
      const rounded = v => { const x = parseFloat(v), d = (String(v).split('.')[1] || '').replace(/\D/g, '').length; return plain.some(b => Math.abs(b - x) <= 0.5 * 10 ** -d + 1e-9); };
      const issues = [], minor = [];
      // (the Conclusion section without the declarations the file puts after it: acknowledgements, contributions, funding)
      const DECL = /\n\s*(?:acknowledg\w*|authors?[’']?\s*contributions?|author contributions?|funding|financial support|conflicts? of interest|competing interests?|declarations?|data availability|ethic(?:s|al)|consent|abbreviations|references)\b/i;
      const ownC = (m => (m ? own.slice(0, m.index) : own))(own.match(DECL));
      const mineS = sentencesOf(ownC).filter(x => cw(x).length >= 4);
      for (const st of mineS) {
        const vals = [...st.matchAll(/(?<![\w.,-])\d+\.\d+(?:\s*%)?(?![\w.]*\d)|(?<![\w.,-])\d+\s*%/g)].map(m => m[0].replace(/\s+/g, ''));
        const lost = uniq(vals.filter(v => !hasNumber(v, backing) && !rounded(v)));
        if (lost.length) { issues.push(`Conclusion: “${clip(st, 200)}” – ${lost.slice(0, 4).join(', ')} not in the Discussion or the Results`); continue; }
        const w = cw(st);
        let best = null, share = 0;
        for (const r of D) { const rw = new Set(cw(r)); const k = w.filter(x => rw.has(x)).length / w.length; if (k > share) { share = k; best = r; } }
        if (!best || share < 0.2) { minor.push(`Conclusion: “${clip(st, 200)}” – not discussed in these words in the Discussion`); continue; }
        if (share < 0.55) continue;
        const why = [dir(st) && dir(best) && dir(st) !== dir(best) && 'the opposite direction', sig(st) && sig(best) && sig(st) !== sig(best) && rel(st) === rel(best) && 'the opposite significance'].filter(Boolean);
        if (why.length) issues.push(`Conclusion: “${clip(st, 200)}” – Discussion: “${clip(best, 200)}” – ${why.join(' and ')}`);
      }
      if (!mineS.length) return ans('na', 'The Conclusion has no statements to compare');
      return issues.length ? ans('no', `${issues.length} statement(s) of the Conclusion not established in the Discussion`, [...issues, ...minor.map(m => `Minor (for the editor): ${m}`)].slice(0, 15))
        : ans('yes', `The ${mineS.length} statement(s) of the Conclusion keep to what the Discussion established (values and direction)${minor.length ? `; ${minor.length} worded otherwise (for the editor)` : ''}`, minor.map(m => `Minor (for the editor): ${m}`).slice(0, 10));
    };
    if (!own.trim() && !discText.trim()) { items['concl-discussion'] = ans('no', 'No Conclusion or Discussion was found'); items['concl-objectives'] = ans('no', 'No Conclusion was found'); }
    else {
      if (!own.trim()) items['concl-discussion'] = ans('na', 'No Conclusion section of its own: the Discussion ends the paper');
      else if (sectionsAi?.conclusion) {
        const issues = shown(sectionsAi.conclusion.issues, [['aQuote', 'Conclusion', own], ['bQuote', 'Discussion', discussion]]);
        items['concl-discussion'] = aiPoint(sectionsAi.conclusion.same, issues, 'The Conclusion keeps to what the Discussion established', 'statement(s) of the Conclusion not established in the Discussion');
        if (items['concl-discussion'].value == null) items['concl-discussion'] = ruleConcl();
      } else items['concl-discussion'] = ruleConcl();
      const o = sectionsAi?.objectives;
      if (o) {
        const aims = (o.objectives || []).map(x => clip(x, 160)).filter(Boolean);
        const left = (o.unanswered || []).map(x => clip(x, 160)).filter(Boolean);
        items['concl-objectives'] = !left.length && o.allAnswered !== false ? ans('yes', `${clip(o.reason, 250)} (read by AI)`, aims.map(x => `Objective: ${x}`), 'ai')
          : left.length ? ans('no', `${left.length} objective(s) not answered in the Conclusion (read by AI)`, [...left.map(x => `Not answered: ${x}`), ...aims.filter(x => !left.includes(x)).map(x => `Answered: ${x}`)], 'ai')
            : ans(o.allAnswered === false ? 'no' : 'yes', `${clip(o.reason, 250)} (read by AI)`, aims.map(x => `Objective: ${x}`), 'ai');
      } else {
        // (shared words alone cannot say an aim is unanswered: "protected the liver" answers "evaluate the hepatoprotective effect")
        items['concl-objectives'] = aim ? ans(share >= 0.2 ? 'yes' : 'no', `${Math.round(share * 100)}% of the aim’s main words are in the Conclusion${share >= 0.2 ? ': the Conclusion answers the aim' : ': the Conclusion does not answer the aim stated in the Introduction'}`, [`Aim: “${clip(aim, 200)}”`, `Conclusion: “${clip(own || discText.slice(-400), 200)}”`])
          : ans('no', 'No aim or objective is stated in the Introduction for the Conclusion to answer', [`Conclusion: “${clip(own || discText.slice(-400), 200)}”`]);
      }
    }
  }

  // ---- Declarations
  {
    const all = `${body}\n${refsText.slice(0, 2000)}`;
    const need = [
      // "Author’s contributions" (one apostrophe-s) and "Authorship contribution" too
      ['Acknowledgments', /\backnowledge?ments?\b/i], ['Authors’ contributions', /\b(?:authors?['’]?s?['’]?\s*contributions?|authorship contributions?|contribution of (?:the )?authors|contributors(?:hip)?\b|CRediT|author statement)\b/i],
      ['Funding', /\bfunding\b|\bfinancial (?:support|disclosure)\b|\bgrant (?:no|number)|\bsources? of support\b/i], ['Data availability statement', /\bdata (?:availability|sharing|access)\b|\bavailability of (?:data|materials)\b/i],
      ['Ethical approval', /\bethic(?:al|s) (?:approval|statement|committee|clearance|review|board)|\binstitutional review board\b|\bIRB\b|\bIACUC\b|\bethical considerations?\b|\bapproved by the [^.]{0,80}\b(?:ethic|review board|animal care)/i], ['Conflict of interest', /\bconflicts? of interests?\b|\bcompeting interests?\b|\bdeclaration of interests?\b|\bdisclosure of interests?\b/i]
    ];
    const missing = need.filter(([, re]) => !re.test(all)).map(([n]) => n);
    items.declarations = ans(missing.length ? 'no' : 'yes', missing.length ? `Missing: ${missing.join(', ')}` : 'Acknowledgments, Authors’ contributions, Funding, Data availability, Ethical approval and Conflict of interest are all present', missing.map(n => `${n}: not found`));
  }
  {
    // a clinical trial: its registry and number (a WHO Primary Registry), prospective or retrospective (with the reason
    // when late), and the ethics committee's approval number
    const trial = ['rct', 'nonrandomized'].includes(type0.key) || /\b(?:randomi[sz]ed (?:controlled |clinical )*trial|clinical trial|interventional study)\b/i.test(`${title} ${abstract}`);
    if (!trial) items['trial-reg'] = ans('na', `Not a clinical trial (${type0.label || items._type?.kind || 'article type read from the text'})`);
    else {
      const REG = /\b(?:NCT\d{8}|ISRCTN\d{8}|IRCT\d{6,}N\d+|IRCT[\w-]{6,}|CTRI\/\d{4}\/\d{2,3}\/\d{3,7}|ChiCTR[-\w]{6,}|ACTRN\d{14}|DRKS\d{8}|PACTR\d{12,}|JPRN-\w+|KCT\d{7}|TCTR\d{11}|EUCTR[\d-]{8,}|NTR\d{3,}|SLCTR\/\d{4}\/\d+|RBR-\w+|ANZCTR\w*|NL\d{4,})\b/;
      const all = `${body}\n${word?.notes?.join('\n') || ''}`;
      const reg = all.match(REG);
      const registry = all.match(/\b(?:ClinicalTrials\.gov|ISRCTN|Iranian Registry of Clinical Trials|IRCT|Clinical Trials Registry[- ]India|CTRI|Chinese Clinical Trial Registry|ChiCTR|ANZCTR|Australian New Zealand Clinical Trials Registry|DRKS|Pan African Clinical Trials Registry|PACTR|WHO (?:ICTRP|International Clinical Trials Registry Platform)|EU Clinical Trials Register|Thai Clinical Trials Registry)\b/i);
      const timing = all.match(/[^.]*\b(?:prospectively|retrospectively) registered\b[^.]*\.|[^.]*\bregistered (?:prospectively|retrospectively)\b[^.]*\./i);
      const late = timing && /retrospective/i.test(timing[0]);
      const why = late && /\b(?:because|due to|owing to|as the|reason|was not (?:required|mandatory)|unaware)\b/i.test(timing[0]);
      const irb = all.match(/[^.]*\b(?:ethic\w*|IRB|ERC|IEC|review board|bioethics?)\b[^.]{0,160}?(?:No\.?|number|Ref(?:erence)?\.?|#|code|ID|approval)\s*[:.#]?\s*[\w/().-]*\d[\w/().-]*[^.]*\./i);
      const miss = [!reg && 'trial registration number', !registry && !reg && 'registry name', !timing && 'whether registration was prospective or retrospective', late && !why && 'the reason for retrospective registration', !irb && 'ethics committee approval number'].filter(Boolean);
      items['trial-reg'] = ans(miss.length ? 'no' : 'yes', miss.length ? `Clinical trial: not stated – ${miss.join('; ')}` : `Registered${reg ? ` (${reg[0]})` : ''}, ${late ? 'retrospectively with the reason given' : 'prospectively'}, with the ethics approval number`,
        [reg && `Registration: ${reg[0]}${registry ? ` (${registry[0]})` : ''}`, timing && `“${clip(timing[0], 200)}”`, irb && `Ethics: “${clip(irb[0], 200)}”`].filter(Boolean));
    }
  }
  {
    const r = screening || null;
    const pl = r?.plagiarism && !r.plagiarism.error && !r.plagiarism.pending ? r.plagiarism.summary : null;
    const num = v => (v === '' || v == null || !Number.isFinite(Number(v)) ? null : Number(v));
    // the AI score: typed by the editor, else the report's AI-text detector, its Module 4 indicator or the one next to
    // the similarity, else the same indicator worked out here from the manuscript's text (local, free): the point never
    // shows the similarity without an AI score (10 Dec 2026)
    const reportAi = num(r?.plagiarism?.external?.aiText) ?? num(r?.papermill?.details?.aiWriting?.score) ?? num(r?.plagiarism?.aiWriting?.score);
    let ownAi = null;
    if (num(scores.ai) == null && reportAi == null) { try { ownAi = num(require('../integrity/aiWriting').analyzeAiWriting(body)?.details?.score); } catch (e) { ownAi = null; } }
    const aiPct = num(scores.ai) ?? reportAi ?? ownAi;
    const aiFrom = num(scores.ai) != null ? 'entered by the editor' : reportAi != null ? (num(r?.plagiarism?.external?.aiText) != null ? 'AI-text detector of the Full Screening Report' : 'AI-writing indicator of the Full Screening Report') : ownAi != null ? 'AI-writing indicator worked out from this manuscript' : '';
    const si = num(scores.si) ?? num(pl?.similarity);
    const single = num(scores.single) ?? num(pl?.largestSource);
    const parts = [], bad = [];
    if (aiPct != null) { parts.push(`AI ${aiPct}% (${aiFrom})`); if (aiPct > 30) bad.push(`AI ${aiPct}% (no more than 30%)`); }
    const from = k => (num(scores[k]) != null ? 'entered by the editor' : 'Full Screening Report');
    if (si != null) { parts.push(`overall similarity ${si}% (${from('si')})`); if (si > 19) bad.push(`Overall similarity ${si}% (no more than 19%)`); }
    if (single != null) { parts.push(`largest single source ${single}% (${from('single')})`); if (single > 5) bad.push(`Largest single source ${single}% (no more than 5%)`); }
    const missing = [aiPct == null && 'AI', si == null && 'overall similarity', single == null && 'individual similarity'].filter(Boolean);
    // each score against its threshold, so a Yes shows what it rests on
    const each = [aiPct != null && `AI score: ${aiPct}% – limit 30% – ${aiPct > 30 ? 'above' : 'within'} (${aiFrom})`, si != null && `Overall similarity (SI): ${si}% – limit 19% – ${si > 19 ? 'above' : 'within'} (${from('si')})`,
      single != null && `Largest individual source: ${single}% – limit 5% – ${single > 5 ? 'above' : 'within'} (${from('single')})`, ...missing.map(m => `${m}: not documented – run the Full Screening of this manuscript (or type it)`)].filter(Boolean);
    const aiNote = aiPct != null && num(scores.ai) == null && num(r?.plagiarism?.external?.aiText) == null ? ['AI: the portal’s AI-writing indicator (vocabulary and sentence patterns), not a detector score – type the detector’s % if the journal used one'] : [];
    // a score that is not documented does not meet the threshold yet: No, with what is missing (the Report asks for the
    // Full Screening Report or the scores), never left open
    items.screening = !parts.length ? ans('no', 'No screening scores documented: run the Full Screening of this manuscript (or type the AI and similarity percentages)', missing.map(m => `${m}: not documented`))
      : ans(bad.length || missing.length ? 'no' : 'yes', `${parts.join(', ')}${missing.length ? `; not documented: ${missing.join(', ')} – run the Full Screening of this manuscript (or type the scores)` : ''}`, [...bad, ...each, ...aiNote]);
    if (missing.length && !bad.length) items.screening.action = `Run the Full Screening of this manuscript (or record the scores) to document the ${missing.join(' and ')}; then check them against the limits (AI ≤ 30%, overall similarity ≤ 19%, single source ≤ 5%).`;
  }
  {
    // no Paper List pasted: the authors of the screened submission (the Full Screening Report's) stand for it, else the
    // title page is compared with the Authors' contributions
    const reportAuthors = (Array.isArray(screening?.meta?.authors) ? screening.meta.authors : []).map(a => (typeof a === 'string' ? a : a?.name || [a?.given, a?.family].filter(Boolean).join(' '))).map(n => String(n).replace(/^(?:(?:dr|prof|professor)\.?\s+)+/i, '').trim()).filter(Boolean);
    const list = String(paperList || '').trim() || reportAuthors.join('; ');
    const fromReport = !String(paperList || '').trim() && reportAuthors.length > 0;
    if (!list) {
      const mine = (meta.authors || []).map(a => a.name);
      // the Authors' contributions ("Author’s contributions", curly apostrophe or not) up to the next declaration; each
      // title-page author named there by surname or initials ("TW", "T.W.")
      const head = body.match(/(?:^|\n)[^\S\n]*(?:\d+(?:\.\d+)*\.?\s*)?(?:authors?['’`]?s?['’`]?\s+contributions?|authorship contributions?|contributions? of (?:the )?authors|CRediT authorship contribution statement)\b\s*:?/i);
      const block = head ? body.slice(head.index + head[0].length, head.index + head[0].length + 2000).split(/\n\s*(?:\d+(?:\.\d+)*\.?\s*)?(?:funding|conflicts? of interests?|competing interests?|data availability|ethic(?:al|s)|acknowledge?ments?|references|declaration)\b/i)[0] : '';
      const plain = s => s.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase();
      const blk = plain(block);
      const co = !block.trim() ? { found: false } : {
        found: true, allAuthors: /\ball authors\b/i.test(block) && !mine.some(n => blk.includes(plain(n.split(/\s+/).pop()))),
        unnamed: mine.filter(n => {
          const w = plain(n).replace(/[^a-z\s-]/g, ' ').trim().split(/\s+/);
          const ini = w.map(x => x.split('-').map(y => y[0]).join('')).join('');
          const flat = s => s.replace(/[^a-z]+/g, ' ').trim();
          return !flat(blk).includes(flat(w.join(' '))) && !(w[w.length - 1].length > 2 && blk.includes(w[w.length - 1])) && !(ini.length >= 2 && new RegExp(`\\b${ini.split('').join('\\.?\\s?-?')}\\.?\\b`, 'i').test(block));
        })
      };
      if (co.allAuthors) co.unnamed = [];
      items['paper-list'] = !mine.length ? ans('no', 'No author names were found on the title page to match with the Paper List')
        : !co.found ? ans('no', `No Paper List was given and the manuscript has no Authors’ contributions to check the ${mine.length} author name(s) against – paste the Paper List authors`, mine.map(n => `Title page: ${n}`))
          : co.unnamed.length ? ans('no', `${co.unnamed.length} title-page author(s) not named in the Authors’ contributions (no Paper List given)`, co.unnamed.map(n => `Title page: “${n}” – not in the Authors’ contributions`))
            : ans('yes', `No Paper List was given: all ${mine.length} title-page author(s) are the ones named in the Authors’ contributions${co.allAuthors ? ' (“all authors”)' : ''}`, mine.map(n => `Title page: ${n}`));
      if (items['paper-list'].value === 'no') items['paper-list'].action = !co.found ? 'Compare the authors with the Paper List (paste it in the Galley Proof Checklist) and add an Authors’ contributions statement naming every author.' : 'Name every title-page author in the Authors’ contributions, and make the names identical to the Paper List.';
    } else {
      const norm = s => s.normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^A-Za-z\s.-]/g, ' ').replace(/\s+/g, ' ').trim();
      const listed = list.split(/\s*(?:;|\n|,(?!\s*(?:Jr|Sr)\b)|\band\b|&)\s*/).map(norm).filter(x => x.length > 2);
      const mine = (meta.authors || []).map(a => norm(a.name));
      const det = [];
      const nk = s => s.toLowerCase();
      mine.forEach((m, i) => { if (!listed.some(l => l === m)) det.push(`Manuscript: “${m}” – ${listed.some(l => nk(l) === nk(m)) ? 'differs in capitals' : listed[i] ? `Paper List has “${listed[i]}”` : 'not on the Paper List'}`); });
      listed.forEach(l => { if (!mine.some(m => nk(m) === nk(l))) det.push(`Paper List: “${l}” – not among the manuscript’s authors`); });
      if (mine.length === listed.length && !det.length && mine.some((m, i) => m !== listed[i])) det.push('Same names in a different order');
      const src = fromReport ? 'the authors of the screened submission (Full Screening Report; no Paper List pasted)' : 'the Paper List';
      items['paper-list'] = ans(det.length ? 'no' : 'yes', det.length ? `${det.length} difference(s) between the manuscript’s ${mine.length} author(s) and ${src} (${listed.length})` : `All ${mine.length} author names match ${src} exactly`, fromReport ? det.map(d => d.replace(/Paper List/g, 'screened submission')) : det);
    }
  }

  // ---- Language and style
  {
    const hits = [];
    const T = main.replace(/[“"][^”"]{0,300}[”"]/g, ' ');
    for (const m of T.matchAll(/\b(I|we|We|our|Our|us|Us|my|My|ours)\b/g)) {
      if (m[1] === 'I' && /\b(?:phase|type|class|grade|stage|table|fig\.?|figure|group|complex|schedule|compound|part|section|experiment|study|level|category|series|day|week|model|lane|area|zone|region|site|form|isoform|chapter|appendix|period|cycle|trial|step)\s*$/i.test(T.slice(Math.max(0, m.index - 14), m.index))) continue;
      hits.push(m);
    }
    const counts = {};
    for (const m of hits) counts[m[1].toLowerCase()] = (counts[m[1].toLowerCase()] || 0) + 1;
    items.pronouns = ans(hits.length ? 'no' : 'yes', hits.length ? `${hits.length} personal pronoun(s): ${Object.entries(counts).map(([w, n]) => `${w} ${n}×`).join(', ')}` : 'No personal pronouns in the main text', hits.slice(0, 15).map(m => `“${around(T, m.index, m[1].length, 110)}”`));
  }
  {
    const det = [];
    const hs = S.heads.filter(h => h.key !== 'abstract').map(h => h.line.trim().toLowerCase());
    for (const h of uniq(hs.filter((x, i) => hs.indexOf(x) !== i))) det.push(`Heading repeated: “${h}”`);
    const seen = new Map();
    // the legends' standard lines are repeated on purpose (each caption and table footnote states n, mean ± SD, symbols)
    const keyOf = x => x.toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
    const legend = new Set([...caps.map(c => c.text), ...tables.map(t => t.footnote || '')].flatMap(x => x.split(/(?<=[.!?])\s+/)).map(keyOf));
    const capSet = new Set(caps.map(c => c.text));
    for (const s of lines.filter(l => !capSet.has(l.trim())).join('\n').slice(Math.max(0, body.indexOf(main.slice(0, 40)))).split(/(?<=[.!?])\s+/)) {
      const k = keyOf(s);
      if (k.split(' ').length < 12 || legend.has(k) || /\b(?:p\s*[<>]|mean\s*±|n\s*=\s*\d)/i.test(s) && /signific|compared/i.test(s) && s.length < 200) continue;
      // a list of abbreviations under each figure or table ("IL-6: Interleukin-6; TNF-α: ...") is repeated on purpose
      if ((s.match(/\b[A-Z][\w-]{0,9}\s*[:=]\s*[A-Za-z]/g) || []).length >= 3) continue;
      if (seen.has(k)) { if (seen.get(k) === 1) det.push(`Sentence repeated: “${clip(s, 140)}”`); seen.set(k, 2); } else seen.set(k, 1);
    }
    // "[]" is left by an empty superscript (an affiliation mark, a citation number) when the Word file is read: not a placeholder
    for (const m of main.matchAll(/\[(?:insert|author|citation|cite|ref|reference|xx+|tbd|todo|add|name|year)[^\]]{0,30}\]|\bX{3,}\b|\bTBD\b|\bTODO\b|lorem ipsum|Error! (?:Reference source not found|Bookmark not defined)|\?\?\?+|<\s*insert[^>]*>|\(\s*\)|\bxx\.xx\b/gi)) det.push(`Placeholder: “${around(main, m.index, m[0].length, 100)}”`);
    items.duplicates = ans(det.length ? 'no' : 'yes', det.length ? `${det.length} problem(s): repeated headings, repeated sentences or unfilled placeholders` : 'No repeated headings, repeated sentences or placeholders', det);
  }
  {
    // review / case report / original research: the rules tell these apart reliably (no second AI call)
    const type = RS.articleType(title, abstract, body);
    const kind = /\bmini[- ]?review\b/i.test(title) ? ['mini-review', 4000] : /\b(?:perspective|commentary|viewpoint|opinion)\b/i.test(title) ? ['perspective', 4000]
      : type.key === 'case-report' ? ['case report', 2000] : (['systematic-review', 'scoping-review'].includes(type.key) || /review/i.test(type.specify || '') || /\breview\b/i.test(title)) ? ['review', 12000] : ['original research', 8000];
    const tableWords = tables.filter(t => t.inBody !== false).reduce((a, t) => a + words(t.rows.flat().join(' ')), 0);
    const n = Math.max(0, -tableWords + words(main.replace(new RegExp(caps.map(c => c.text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|') || '$^', 'g'), '')));
    items['word-count'] = ans(n <= kind[1] ? 'yes' : 'no', `About ${n.toLocaleString('en-US')} words without the abstract and references; ${kind[0]}: at most ${kind[1].toLocaleString('en-US')}`);
    items._type = { key: type.key, kind: kind[0] };
  }

  // ---- Reporting checklist
  // none uploaded as the checklist: one sent among the supplementary files, or a checklist table at the end of the
  // manuscript, is the authors' checklist
  if (!checklists.length) {
    const isChk = t => (t.rows || []).length > 5 && /\bitems?\b|\bno\.?\b/i.test((t.rows[0] || []).join(' ')) && /\b(?:page|reported|location|line)s?\b/i.test(t.rows.slice(0, 2).flat().join(' '));
    const GUIDES = /\b(?:CONSORT|STROBE|RECORD|CARE|PRISMA(?:-ScR)?|ARRIVE|TREND|STARD|TRIPOD|COREQ|CHEERS|SPIRIT|SQUIRE)\b/;
    checklists = supplements.filter(s => (GUIDES.test(s.text || '') && /\bchecklist\b/i.test(s.text || '')) || (s.tables || []).some(isChk));
    const inMs = tables.filter(isChk);
    if (!checklists.length && inMs.length) checklists = [{ name: 'the checklist table in the manuscript', text: inMs.map(t => t.rows.map(r => r.join('\t')).join('\n')).join('\n'), tables: inMs.map(t => ({ rows: t.rows })) }];
  }
  {
    const T = RS.TYPES.find(t => t.key === items._type.key);
    const guide = T?.guideline || null;
    const ctext = checklists.map(c => c.text).join('\n');
    if (!guide && !checklists.length) items['reporting-checklist'] = ans('na', `No reporting guideline applies to this article type (${items._type.kind}, ${T?.label || 'Others'})`);
    else if (!checklists.length) {
      const inText = /\b(?:CONSORT|STROBE|RECORD|CARE|PRISMA(?:-ScR)?|ARRIVE|TREND)\b[^.\n]{0,60}checklist/i.test(body);
      items['reporting-checklist'] = ans('no', `${T?.label}: the ${guide} checklist is required${inText ? ' (the text mentions it)' : ''} – upload the checklist file the authors sent to check it`);
    } else {
      const named = (ctext.match(/\b(?:CONSORT|STROBE|RECORD|CARE|PRISMA(?:-ScR)?|ARRIVE|TREND|STARD|TRIPOD|COREQ|CHEERS|SPIRIT|SQUIRE)\b/g) || [])[0] || null;
      const rows = ctext.split('\n').filter(l => l.trim().length > 15);
      const withPage = rows.filter(l => /\b(?:page|pg\.?|p\.)\s*\d+|\b(?:lines?|ln\.?)\s*\d+|\t\s*\d{1,3}(?:\s*[-–,]\s*\d{1,3})*\s*$|\s\d{1,3}(?:\s*[-–,]\s*\d{1,3})*\s*$/i.test(l));
      const na = rows.filter(l => /\b(?:N\/?A|not applicable)\b/i.test(l));
      // attached and the right guideline (its locations and items are the next points)
      const ok = named && (!guide || guide.split(/\s+or\s+/).some(g => named.startsWith(g.replace(/[^A-Z-]/g, ''))));
      items['reporting-checklist'] = ans(ok ? 'yes' : 'no', `${checklists.map(c => c.name).join(', ')}: ${named ? `${named} checklist` : 'no guideline named'}; ${withPage.length} item(s) with a page or line number${na.length ? `, ${na.length} marked not applicable` : ''}${guide && named && !ok ? ` (the article type needs ${guide})` : ''}`);
    }
  }

  {
    // the checklist's own rows: the table rows of a Word checklist (item, recommendation, location, comment), else its
    // lines; a row answering an item names where it is reported, a row marked not applicable says why
    const T = RS.TYPES.find(t => t.key === items._type.key);
    const guide = T?.guideline || null;
    const rows = checklists.flatMap(c => (c.tables?.length ? c.tables.flatMap(t => t.rows.slice(1).map(r => r.map(x => String(x || '').trim()))) : String(c.text || '').split('\n').map(l => l.split('\t').map(x => x.trim()))))
      .filter(r => r.join(' ').trim().length > 15 && !/^\s*(?:section|topic|item|checklist item|recommendation)\b/i.test(r.join(' ')));
    const idOf = r => (r.find(c => /^\d{1,2}[a-z]?(?:\s*[,&]\s*[a-z])?$/i.test(c)) || '').toLowerCase();
    const textOfRow = r => r.join(' | ');
    const isNA = r => /\b(?:N\/?A|not applicable)\b/i.test(textOfRow(r));
    const notReported = rows.filter(r => /\bnot reported\b/i.test(textOfRow(r)));
    const reported = rows.filter(r => !isNA(r) && !/\bnot reported\b/i.test(textOfRow(r)));
    const PAGE = /\b(?:page|pg\.?|p\.)\s*\d+|\b(?:lines?|ln\.?)\s*\d+|(?:^|\|)\s*\d{1,3}(?:\s*[-–,]\s*\d{1,3})*\s*(?:\||$)/i;
    const HEAD = /\b(?:title|abstract|introduction|background|methods?|materials|results?|discussion|conclusions?|declarations?|ethic\w*|funding|acknowledg\w*|references?|figure|table|supplement\w*|statistical analysis|study design|participants|limitations?)\b/i;
    // (no checklist with the manuscript, its supplementary files or its tables: each point is No - its items cannot list
    // headings, pages, excerpts or justified NAs that are not there)
    const noChecklist = what => (!guide ? ans('na', `No reporting guideline applies to this article type (${items._type.kind})`) : ans('no', `The ${guide} checklist is not with the manuscript or its supplementary files, so ${what} – the authors send the completed checklist (or upload it here if they did)`));
    if (!checklists.length || !rows.length) {
      items['chk-locations'] = noChecklist('no item gives its heading, subheading and page number');
      items['chk-excerpts'] = noChecklist('no item quotes the manuscript');
      items['chk-subitems'] = noChecklist('its items and sub-items are not addressed');
      items['chk-na'] = noChecklist('its “Not applicable” items are not justified');
      if (checklists.length && !rows.length) for (const k of ['chk-locations', 'chk-excerpts', 'chk-subitems', 'chk-na']) items[k] = ans('no', `No checklist items could be read from ${checklists.map(c => c.name).join(', ')}: the authors send the checklist as a Word table (item, location, comment)`);
      if (guide) for (const k of ['chk-locations', 'chk-excerpts', 'chk-subitems', 'chk-na']) items[k].action = `Send the completed ${guide} checklist (a Word table: item, location with heading, subheading and page, text excerpt, comment) and check it.`;
    } else {
      // heading and page number in each reported item
      const noLoc = reported.filter(r => !(PAGE.test(textOfRow(r)) && HEAD.test(r.slice(1).join(' '))));
      items['chk-locations'] = ans(noLoc.length ? 'no' : 'yes', noLoc.length ? `${noLoc.length} of ${reported.length} reported item(s) without both a heading and a page number` : `All ${reported.length} reported items give the heading and page number`, noLoc.slice(0, 15).map(r => `Item ${idOf(r) || '?'}: “${clip(textOfRow(r), 140)}”`));
      // an excerpt of the manuscript (eight words or more, in quotation marks or not) found word for word in it
      const mk = s => String(s || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
      const ms = mk(body);
      const excerpt = r => {
        const cands = r.flatMap(c => [...c.matchAll(/[“"']([^”"']{30,})[”"']/g)].map(m => m[1]).concat(c.split(/\s*[;|]\s*/).filter(x => words(x) >= 8)));
        return cands.find(x => { const k = mk(x).split(' ').slice(0, 12).join(' '); return k.split(' ').length >= 6 && ms.includes(k); }) || null;
      };
      const noEx = reported.filter(r => !excerpt(r));
      items['chk-excerpts'] = ans(noEx.length ? 'no' : 'yes', noEx.length ? `${noEx.length} of ${reported.length} reported item(s) without a text excerpt found in the manuscript` : `All ${reported.length} reported items quote the manuscript word for word`, noEx.slice(0, 15).map(r => `Item ${idOf(r) || '?'}: “${clip(textOfRow(r), 140)}”`));
      // each item and sub-item on a row of its own, answered
      const ids = rows.map(idOf).filter(Boolean);
      const merged = ids.filter(i => /[,&]/.test(i));
      const empty = rows.filter(r => idOf(r) && !isNA(r) && !PAGE.test(textOfRow(r)) && !excerpt(r) && r.filter(c => c.length > 3).length <= 2);
      const nums = uniq(ids.map(i => +i.match(/\d+/)[0]));
      const missingNums = nums.length ? Array.from({ length: Math.max(...nums) }, (x, k) => k + 1).filter(k => !nums.includes(k)) : [];
      const sub = [...merged.map(i => `Items ${i} answered together – answer each sub-item separately`), ...empty.slice(0, 10).map(r => `Item ${idOf(r)}: no location or comment`), ...(missingNums.length && missingNums.length < nums.length ? [`Item number(s) missing from the checklist: ${missingNums.join(', ')}`] : [])];
      items['chk-subitems'] = !ids.length ? ans('no', `${rows.length} row(s) read but none numbered as the guideline’s items and sub-items (1, 2a, 2b …): each must be addressed on a row of its own`, rows.slice(0, 6).map(r => `“${clip(textOfRow(r), 140)}”`))
        : ans(sub.length ? 'no' : 'yes', sub.length ? `${sub.length} problem(s) with the items and sub-items` : `All ${ids.length} items and sub-items answered on rows of their own`, sub);
      // NA justified; no "Not reported"
      const bareNA = rows.filter(r => isNA(r) && words(textOfRow(r).replace(/\b(?:N\/?A|not applicable)\b/gi, '').replace(/^\s*\S+/, '')) < 6);
      const naDet = [...notReported.slice(0, 10).map(r => `“Not reported”: item ${idOf(r) || '?'} – “${clip(textOfRow(r), 120)}”`), ...bareNA.slice(0, 10).map(r => `NA without a reason: item ${idOf(r) || '?'} – “${clip(textOfRow(r), 120)}”`)];
      items['chk-na'] = ans(naDet.length ? 'no' : 'yes', naDet.length ? `${notReported.length} “Not reported” and ${bareNA.length} unjustified “Not applicable” item(s)` : `${rows.filter(isNA).length} not-applicable item(s), each justified; no “Not reported”`, naDet);
    }
    // the guideline named in the ethical approval statement
    const ethicsHead = body.match(/(?:^|\n)\s*(?:\d+(?:\.\d+)*\.?\s*)?(?:ethic(?:al|s)\b[^\n]{0,40}|institutional review board[^\n]{0,30})\n([^\n]+(?:\n[^\n]+)?)/i);
    const ethicsSent = body.match(/[^.\n]*\b(?:ethic(?:al|s) (?:approval|committee|clearance|statement)|approved by the)\b[^.\n]*\.(?:[^.\n]*\.){0,2}/i);
    const ethics = ethicsHead?.[1] || ethicsSent?.[0] || '';
    if (!guide) items['chk-ethics'] = ans('na', `No reporting guideline applies to this article type (${items._type.kind})`);
    else if (!ethics) items['chk-ethics'] = ans('no', `No Ethical Approval statement was found to name the ${guide} guideline`);
    else {
      const names = guide.split(/\s+or\s+/).map(g => g.replace(/[^A-Za-z-]/g, ''));
      const said = names.find(g => new RegExp(`\\b${escRe(g)}\\b`, 'i').test(ethics));
      items['chk-ethics'] = ans(said ? 'yes' : 'no', said ? `The Ethical Approval statement names the ${said} guideline` : `The Ethical Approval statement does not name the ${guide} guideline`, [`“${clip(ethics, 240)}”`]);
    }
  }

  // ---- Supporting information
  {
    const forms = {
      'Fig. S1': /\bFig\.\s*S\d+/g, 'Figure S1': /\bFigure\s*S\d+/g, 'Supplementary Figure 1': /\bSupplementary (?:Fig(?:ure)?\.?|Figure)s?\s*\d+/gi,
      'Table S1': /\bTable\s*S\d+/g, 'Supplementary Table 1': /\bSupplementary Tables?\s*\d+/gi, 'File S1': /\b(?:File|Data(?:set)?|Material|Video)\s*S\d+/g, 'Supplementary file': /\bSupplementary (?:File|Data|Material|Information)s?\b/gi
    };
    const used = Object.entries(forms).map(([k, re]) => [k, (body.match(re) || []).length]).filter(([, n]) => n);
    if (!used.length) items.supplementary = ans('na', 'No supplementary material cited');
    else {
      const figStyles = used.filter(([k]) => /Fig/.test(k)), tabStyles = used.filter(([k]) => /Table/.test(k));
      const det = [];
      if (figStyles.length > 1) det.push(`Supplementary figures cited in ${figStyles.length} ways: ${figStyles.map(([k, n]) => `“${k}” ${n}×`).join(', ')}`);
      if (tabStyles.length > 1) det.push(`Supplementary tables cited in ${tabStyles.length} ways: ${tabStyles.map(([k, n]) => `“${k}” ${n}×`).join(', ')}`);
      if (/Supplementary (?:Fig|Table)/i.test(used.map(u => u[0]).join(' '))) det.push('PJPS form: “Fig. S1”, “Table S1”');
      const sOrder = callouts(body.replace(/\bFig(?:ure)?\.?\s*S(\d+)/g, 'Fig. $1x'), 'fig');
      void sOrder;
      items.supplementary = ans(det.length ? 'no' : 'yes', `Cited as ${used.map(([k, n]) => `“${k}” (${n}×)`).join(', ')}`, det);
    }
  }
  {
    // the supplementary figures and tables the text cites, against the supplementary files sent: each one there, and
    // the values the text quotes with it found in it
    // (supplementary material placed in the manuscript file itself counts too: its supplementary tables, and the text
    // from a "Supplementary material / data / information" heading or the first "Fig. S1:" / "Table S1:" caption on)
    // (a section holding only a link is not the material: the linked file is downloaded and read instead)
    const inMs = (() => {
      const m = body.match(/\n\s*(?:supplementary|supporting)\s+(?:materials?|data|information|files?)\s*:?\s*\n|\n\s*(?:Fig(?:ure)?\.?\s*S|Table\s*S)1\s*[:.]/i);
      if (!m) return '';
      const sec = body.slice(m.index).split(/\n\s*(?:references?|bibliography)\s*\n/i)[0];
      return sec.replace(/https?:\/\/\S+/g, '').replace(/^\s*(?:supplementary|supporting)\s+\w+\s*:?/i, '').trim().length >= 200 ? sec : '';
    })();
    const linked = supplements.length ? [] : await linkedSupplements(body);
    const allSupp = [...supplements, ...linked];
    const msSuppTables = tables.filter(t => t.supplementary);
    const suppText = [...allSupp.map(s => s.text || ''), inMs].join('\n');
    const suppTables = [...allSupp.flatMap(s => s.tables || []), ...msSuppTables];
    const provided = allSupp.length > 0 || inMs.length > 0 || msSuppTables.length > 0;
    const linkNote = linked.length ? ` (downloaded from the link in the manuscript: ${linked.map(s => s.name).join(', ')})` : '';
    for (const [key, kind, re, label] of [['supp-figures', 'figure', /\b(?:Fig(?:ure)?\.?\s*S|Supplementary (?:Fig(?:ure)?\.?|Figure)s?\s*)(\d+)/gi, 'Fig. S'], ['supp-tables', 'table', /\b(?:Table\s*S|Supplementary Tables?\s*)(\d+)/gi, 'Table S']]) {
      const cited = new Map();
      for (const s of sentencesOf(withoutTables(main))) {
        let from = 0;
        for (const m of s.matchAll(re)) {
          const n = +m[1], seg = s.slice(from, m.index);
          from = m.index + m[0].length;
          const vals = uniq([...seg.matchAll(/(?<![\w.])\d+\.\d+(?:\s*%)?|(?<![\w.])\d+\s*%/g)].filter(v => !/(?:\bp|\bP|[χtFrZ]²?|df|r)\s*[=<>≤≥]\s*$/.test(seg.slice(Math.max(0, v.index - 6), v.index))).map(v => v[0].replace(/\s+/g, '')));
          const c = cited.get(n) || { sentences: [], values: [] };
          c.sentences.push(s); c.values.push(...vals.map(x => ({ x, s })));
          cited.set(n, c);
        }
      }
      if (!cited.size) { items[key] = ans('na', `No supplementary ${kind}s cited in the text`); continue; }
      const names = [...cited.keys()].sort((a, b) => a - b).map(n => `${label}${n}`);
      if (!provided) {
        const hasLink = /\n\s*(?:supplementary|supporting)\s+(?:materials?|data|information|files?)\s*:?\s*\n\s*https?:\/\//i.test(body);
        items[key] = ans('no', `The text cites ${listOf(names, 10)}, but ${hasLink ? 'the supplementary file linked in the manuscript could not be downloaded or read' : 'no supplementary file was uploaded and the manuscript does not contain them'}`, names.map(x => `Not provided: ${x}`));
        items[key].action = `Send the supplementary file(s) with ${listOf(names, 10)} (or upload them with the checklist), or remove the citations from the text.`;
        continue;
      }
      const det = [], ok = [];
      let quoted0 = 0;
      for (const n of [...cited.keys()].sort((a, b) => a - b)) {
        const capRe = kind === 'figure' ? new RegExp(`\\b(?:Fig(?:ure)?\\.?\\s*S|Supplementary Fig(?:ure)?\\.?\\s*)${n}\\b`, 'i') : new RegExp(`\\b(?:Table\\s*S|Supplementary Table\\s*)${n}\\b`, 'i');
        const tbl = kind === 'table' ? suppTables.filter(t => t.supplementary && +((t.caption || '').match(/S\s*(\d+)/i) || [])[1] === n || capRe.test(t.caption || '')) : [];
        const present = capRe.test(suppText) || tbl.length;
        if (!present) { det.push(`${label}${n}: cited in the text but not found in the supplementary files`); continue; }
        // the values the text quotes with it: in that table, else anywhere in the supplementary text (captions, notes)
        const have = numbersIn(tbl.length ? tbl.map(t => t.rows.flat().join(' | ')).join(' | ') : suppText);
        const vals = cited.get(n).values;
        quoted0 += vals.length;
        const miss = vals.filter(v => !hasNumber(v.x, have));
        if (miss.length && miss.length >= Math.ceil(vals.length / 2)) for (const v of miss) det.push(`${v.x} (${label}${n}): not in the supplementary ${kind} – “${clip(v.s, 150)}”`);
        else ok.push(`${label}${n}: ${vals.length ? `${vals.length - miss.length} of ${vals.length} value(s) quoted found` : 'present (no values quoted)'}`);
      }
      // (a supplementary figure the text cites without values: present with its caption is all the text can be held to)
      items[key] = ans(det.length ? 'no' : 'yes', det.length ? `${det.length} problem(s): supplementary ${kind}s missing or values not matching the text${linkNote}` : `${listOf(names, 10)} found in the supplementary ${allSupp.length ? 'files' : 'material of the manuscript'}${linkNote}${quoted0 ? '; the values the text quotes match them' : '; the text quotes no values from them'}`, [...det, ...ok]);
    }
  }

  // ---- References
  {
    if (!refs.length) items['journal-abbrev'] = ans('no', 'No reference list was found');
    else {
      const nlm = await nlmP.catch(() => []);
      let cp = null;
      try { cp = C.checkCompliance(refs, { records: [], body, nlm }); } catch (e) { try { cp = C.checkCompliance(refs, { records: [], body, nlm: [] }); } catch (e2) { cp = null; } }
      // (the style check failing on an odd reference list: the journal names compared with the NLM list alone)
      if (!cp) {
        const key = t => String(t || '').toLowerCase().replace(/[^a-z0-9]/g, '');
        cp = { entries: refs.map((x, i) => {
          const name = String(x.journal || '').trim();
          let exp = nlm[i]?.isoAbbrev || '';
          try { exp = exp || C.abbreviateJournal(name) || ''; } catch (e) { exp = exp || ''; }
          return { index: i + 1, deviations: name && exp && key(exp) !== key(name) ? [{ rule: 'journal', severity: 'warn', found: name, expected: exp, message: `Journal name abbreviated (ISO / NLM abbreviation${nlm[i]?.source ? `, from the ${nlm[i].source}` : ''})` }] : [] };
        }) };
      }
      const bad = cp.entries.filter(e => e.deviations.some(d => d.rule === 'journal' && d.severity !== 'info'));
      const det = bad.map(e => { const d = e.deviations.find(x => x.rule === 'journal'); return `[${e.index}] ${clip(d.found || '', 70)}${d.expected ? ` → ${d.expected}` : ''}: ${d.message}`; });
      items['journal-abbrev'] = ans(bad.length ? 'no' : 'yes', bad.length ? `${bad.length} of ${refs.length} references with the journal name not abbreviated as PJPS asks (ISO / NLM abbreviation, comma after it)` : `Journal names of all ${refs.length} references abbreviated as PJPS asks`, det);
    }
  }
  {
    if (!docx) {
      const n = (body.match(/\bet\.?\s*al\b/g) || []).length;
      items['et-al'] = ans(n ? null : 'na', n ? `${n} “et al.”; italics can only be checked in a Word file` : 'No “et al.” in the text', [], n ? 'manual' : 'auto');
    } else {
      let it = 0, plain = 0;
      const ex = [], dots = [];
      for (const p of docx.paras) for (const m of p.text.matchAll(/\bet\.?\s*al\b(\.?)/g)) {
        // the letters of "et al" (the full stop after it is often left upright; it was counted as part of it before)
        const all = [...Array(m[0].length).keys()].filter(k => /[a-z]/i.test(m[0][k])).every(k => p.ital[m.index + k]);
        if (all) it++; else { plain++; if (ex.length < 12) ex.push(`Not italic: “${clip(p.text.slice(Math.max(0, m.index - 40), m.index + 20), 70)}”`); }
        if (!m[1] && !/^\./.test(p.text.slice(m.index + m[0].length)) && dots.length < 5) dots.push(`Without the full stop: “${clip(p.text.slice(Math.max(0, m.index - 30), m.index + 15), 60)}”`);
      }
      items['et-al'] = !(it + plain) ? ans('na', 'No “et al.” in the manuscript') : ans(plain || dots.length ? 'no' : 'yes', plain ? `${plain} of ${it + plain} “et al.” not in italics` : dots.length ? `All ${it} in italics; ${dots.length} without the full stop` : `All ${it} “et al.” in italics`, [...ex, ...dots]);
    }
  }

  {
    // two papers of one first author and year: a/b after the year; two first authors of one surname and year: their
    // initials in the citations ("Li X et al., 2026; Li H et al., 2026")
    if (!refs.length) items['ref-letters'] = ans('no', 'No reference list was found');
    else {
      const groups = new Map();
      for (const r of refs) {
        const sur = (r.firstAuthorSurname || r.authors?.[0]?.family || '').toLowerCase();
        if (!sur || !Number.isFinite(r.year)) continue;
        const k = `${sur}|${r.year}`;
        groups.set(k, [...(groups.get(k) || []), r]);
      }
      const det = [];
      let pairs = 0;
      for (const [k, list] of groups) {
        if (list.length < 2) continue;
        pairs++;
        const [sur, year] = k.split('|');
        const Sur = list[0].firstAuthorSurname || list[0].authors?.[0]?.family || sur;
        const init = r => (r.authors?.[0]?.given || '').replace(/[^A-Za-z]/g, '').charAt(0).toUpperCase();
        const byInit = new Map();
        for (const r of list) byInit.set(init(r), [...(byInit.get(init(r)) || []), r]);
        // the same author (same initial): a, b, c ... after the year, each letter once
        for (const [i, same] of byInit) {
          if (same.length < 2) continue;
          const sfx = same.map(r => r.yearSuffix || '');
          if (sfx.some(x => !x) || uniq(sfx).length < sfx.length) det.push(`${Sur}${i ? ` ${i}` : ''} (${year}): ${same.length} references ${sfx.some(x => !x) ? 'without a/b after the year' : 'with the same letter'} – ${same.map(r => `[${r.index}]`).join(', ')}`);
        }
        // different authors of one surname: their initials in the citations
        if (byInit.size >= 2) {
          const plain = [...body.matchAll(new RegExp(`\\b${escRe(Sur)}\\s+(?:et\\.?\\s*al\\.?|and\\s+[A-Z][\\w-]+|&\\s*[A-Z][\\w-]+)?,?\\s*\\(?${year}[a-z]?\\b`, 'g'))];
          if (plain.length) det.push(`${Sur} (${year}): ${byInit.size} different first authors (${[...byInit.keys()].filter(Boolean).map(i => `${Sur} ${i}`).join(', ')}) but ${plain.length} citation(s) without their initials – “${around(body, plain[0].index, plain[0][0].length, 90)}”`);
        }
      }
      items['ref-letters'] = !pairs ? ans('na', 'No two references share the first author’s surname and year') : ans(det.length ? 'no' : 'yes', det.length ? `${det.length} reference group(s) not told apart` : `All ${pairs} groups of references sharing a surname and year are told apart (a/b letters or initials)`, det);
    }
  }
  {
    // books and chapters: Chapter Author(s) (Year). Chapter Title. In: Editors (eds.), Book Title, Edition, Publisher,
    // City, pp. range
    const PUBLISHER = /\b(?:[A-Z][\w&.-]*\s+)*(?:Press|Publish\w*|Springer(?:\s+\w+)?|Elsevier|Wiley(?:-\w+)?|CRC|Academic|Pearson|McGraw[- ]Hill|Taylor\s*&\s*Francis|Routledge|Wolters Kluwer|Lippincott[\w\s&]*|Saunders|Mosby|Thieme|Karger|Humana|Woodhead|IntechOpen|InTech|Bentham[\w\s]*|CABI|Jaypee[\w\s]*|Nova Science)\b/;
    // a chapter ("... In: ...") or a book: no journal volume and pages, and a publisher, an edition or no journal at all
    const isChapter = r => r.type === 'book-chapter' || /\.\s+In:\s/.test(r.raw || '');
    const isBook = r => r.type === 'book' || r.looksLikeBook || (!r.volume && !r.issue && !r.doi && !r.looksLikeWeb && !(r.urls || []).length && (PUBLISHER.test(r.raw || '') || /\b\d+(?:st|nd|rd|th)\s+(?:ed|edn|edition)\b/i.test(r.raw || '') || (!r.journal && !r.pages && (r.title || '').length > 10)));
    const books = refs.filter(r => isChapter(r) || isBook(r));
    if (!books.length) items['book-format'] = ans('na', 'No book or book-chapter references');
    else {
      const det = [];
      for (const r of books) {
        const raw = String(r.raw || '');
        const chapter = isChapter(r);
        const pub = r.publisher || (raw.match(PUBLISHER) || [])[0];
        const place = r.place || (pub && (raw.slice(raw.indexOf(pub) + pub.length).match(/^\s*,\s*([A-Z][A-Za-z.]+(?:\s[A-Z][A-Za-z.]+)*)/) || [])[1]);
        const miss = [];
        if (!r.authors?.length) miss.push('authors');
        if (!Number.isFinite(r.year)) miss.push('year');
        if (chapter) {
          if (!/\bIn:\s/.test(raw)) miss.push('“In:” before the editors');
          if (!r.editors || !/\(eds?\.?\)/i.test(raw)) miss.push('editors with “(eds.)”');
          if (!r.bookTitle && !r.journal) miss.push('book title');
          if (!/\bpp\.\s*\d+\s*[-–]\s*\d+/.test(raw)) miss.push('page range as “pp. x–y”');
        }
        if (!r.edition && !/\b\d+(?:st|nd|rd|th)\s+(?:ed|edn|edition)\b|\b(?:first|second|third|fourth|fifth|revised)\s+edition\b/i.test(raw)) miss.push('edition');
        if (!pub) miss.push('publisher');
        if (!place) miss.push('city');
        if (miss.length) det.push(`[${r.index}] ${chapter ? 'Chapter' : 'Book'} without ${miss.join(', ')}: ${clip(raw, 130)}`);
      }
      items['book-format'] = ans(det.length ? 'no' : 'yes', det.length ? `${det.length} of ${books.length} book / chapter reference(s) incomplete or out of the PJPS order` : `All ${books.length} book / chapter reference(s) in the PJPS order`, det);
    }
  }

  // ---- Data integrity software: the Full Screening Report's modules (Modules 2 and 3 worked out here when no report
  // is picked: they need only the manuscript)
  {
    const r = screening;
    const lines = r?.screening?.lines || {};
    // Module 1: references found, not retracted, links, journals, duplicates, self-citation, indexing, age
    {
      const s = r?.references?.summary;
      const m = s ? null : await own.m1;
      if (!s && !refs.length) items['int-m1'] = ans('no', 'No reference list was found');
      else if (!s && m) {
        // worked out from the portal's own databases: each reference's registry verification is the Full Screening's
        const det = [...m.retracted, ...m.predatory, ...m.dups, m.old && `${m.old} of ${m.total} reference(s) older than 5 years`, m.pjps && m.pjps / m.total > 0.2 && `${m.pjps} of ${m.total} references cite PJPS (${Math.round(m.pjps / m.total * 100)}%)`].filter(Boolean);
        const bad = m.retracted.length || m.predatory.length || m.dups.length || m.old || (m.pjps && m.pjps / m.total > 0.2);
        items['int-m1'] = ans(bad ? 'no' : 'yes', `Module 1 (worked out from the manuscript – no Full Screening Report): ${m.total} reference(s); ${bad ? 'findings to resolve' : 'no retracted, predatory or duplicate references and none older than 5 years'} (verification of each reference against the registries needs the Full Screening)`, det);
      } else if (!s) items['int-m1'] = ans('no', 'Module 1 could not be worked out and no Full Screening Report of this manuscript was found: run the Full Screening');
      else {
        const j = r.journals?.summary || {};
        const flags = (r.indicators?.flags || []).filter(f => f.severity !== 'info' && f.severity !== 'low');
        const det = [s.suspicious && `${s.suspicious} reference(s) not found in any database (possibly fabricated)`, s.unverified && `${s.unverified} unverified`, s.retracted && `${s.retracted} retracted work(s) cited`,
          s.miscited && `${s.miscited} reference(s) with wrong details`, s.links?.broken && `${s.links.broken} broken link(s)`, j.predatory && `${j.predatory} predatory journal(s)`, j.hijackedClones && `${j.hijackedClones} hijacked journal clone(s)`,
          s.notIndexed && `${s.notIndexed} reference(s) in journals not indexed`, s.ages && (s.ages.y6to10 + s.ages.y11to20 + s.ages.older) && `${s.ages.y6to10 + s.ages.y11to20 + s.ages.older} reference(s) older than 5 years`,
          ...flags.slice(0, 6).map(f => f.message), lines.selfPjps && `Citation pattern: ${lines.selfPjps}`].filter(Boolean);
        const bad = s.suspicious || s.retracted || s.unverified || s.miscited || s.links?.broken || j.predatory || j.hijackedClones || s.notIndexed || flags.length || (s.ages && s.ages.y6to10 + s.ages.y11to20 + s.ages.older);
        items['int-m1'] = ans(bad ? 'no' : 'yes', `Module 1: ${lines.bibliography || `${s.verified} of ${s.total} verified`}`, det);
      }
    }
    // Module 2: PJPS style (the report's, else worked out here from the references)
    {
      // the report's result when it holds one, else worked out here (with the NLM journal list, else without it): a
      // style check that fails on an odd reference list must not leave the point open
      const fromReport = r?.compliance && !r.compliance.error && Array.isArray(r.compliance.entries) ? r.compliance : null;
      let cp = fromReport;
      if (!cp && refs.length) {
        const nlm = await nlmP.catch(() => []);
        try { cp = C.checkCompliance(refs, { records: [], body, nlm }); } catch (e) {
          try { cp = C.checkCompliance(refs, { records: [], body, nlm: [] }); } catch (e2) { console.warn(`[galley] Module 2 not worked out: ${e2.message.slice(0, 160)}`); }
        }
      }
      if (!cp) {
        items['int-m2'] = ans('no', refs.length ? 'Module 2 could not be worked out from this reference list and no Full Screening Report of this manuscript was found' : 'No reference list was found');
        if (refs.length) items['int-m2'].action = 'Run the Full Screening of this manuscript (Module 2: PJPS reference style) and correct the references it lists.';
      }
      else {
        const bad = (cp.entries || []).filter(e => e.deviations?.some(d => d.severity !== 'info'));
        const det = bad.slice(0, 15).map(e => `[${e.index}] ${e.deviations.filter(d => d.severity !== 'info').map(d => d.message).slice(0, 3).join('; ')}`);
        items['int-m2'] = ans(bad.length || cp.summary?.inTextIssues ? 'no' : 'yes', `Module 2${fromReport ? '' : ' (worked out from the manuscript)'}: ${cp.summary ? `${cp.summary.score}% PJPS compliant, ${cp.summary.nonCompliant} reference(s) to fix${cp.summary.inTextIssues ? `, ${cp.summary.inTextIssues} in-text problem(s)` : ''}` : `${bad.length} reference(s) to fix`}`, det);
      }
    }
    // Module 3: citations against the list, claims their sources do not support, citation patterns
    {
      let ct = r?.citations && !r.citations.error && r.citations.summary ? r.citations : null;
      if (!ct && refs.length) { try { ct = require('../checks/citation').checkCitations(body, refs); } catch (e) { ct = null; } }
      const c = ct?.summary;
      if (!c) {
        items['int-m3'] = ans('no', refs.length ? 'Module 3 could not be worked out from this manuscript and no Full Screening Report of it was found' : 'No reference list was found');
        if (refs.length) items['int-m3'].action = 'Run the Full Screening of this manuscript (Module 3: citations against the reference list) and resolve the mismatches it lists.';
      }
      else {
        const unsupported = (r?.claims?.claims || []).flatMap(x => (x.citations || []).filter(y => y.verdict === 'unsupported')).length;
        const det = [c.missing && `${c.missing} citation(s) not in the reference list`, c.uncited && `${c.uncited} reference(s) never cited`, c.yearMismatch && `${c.yearMismatch} year mismatch(es)`, c.spelling && `${c.spelling} author spelling mismatch(es)`,
          c.etAlIssues && `${c.etAlIssues} “et al.” problem(s)`, c.orderIssues && `${c.orderIssues} ordering problem(s)`, c.blocks && `${c.blocks} citation block(s)`, unsupported && `${unsupported} citation(s) not supporting their claim`,
          ...(ct.missing || []).slice(0, 5).map(m => `Not in the list: ${clip(m.citation || m.text || m.key || JSON.stringify(m), 80)}`)].filter(Boolean);
        const bad = c.missing || c.uncited || c.yearMismatch || c.spelling || c.etAlIssues || c.orderIssues || c.blocks || unsupported;
        items['int-m3'] = ans(bad ? 'no' : 'yes', `Module 3${ct === r?.citations ? '' : ' (worked out from the manuscript)'}: ${c.citations} citation(s) of ${c.references} reference(s); ${bad ? 'mismatches to resolve' : 'all matched'}`, det);
      }
    }
    // Module 4: paper-mill signals
    {
      const pm = r?.papermill?.risk ? r.papermill : await own.pm;
      const mine = !r?.papermill?.risk;
      if (!pm?.risk) items['int-m4'] = ans('no', 'Module 4 could not be worked out and no Full Screening Report of this manuscript was found: run the Full Screening');
      else {
        const sig = (pm.signals || []).filter(x => x.code !== 'published-pjps' && x.severity !== 'info');
        items['int-m4'] = ans(pm.risk.level === 'LOW' && !sig.some(x => x.severity === 'high' || x.severity === 'medium') ? 'yes' : 'no', `Module 4${mine ? ' (text signals worked out from the manuscript – no Full Screening Report)' : ''}: paper-mill risk ${pm.risk.level} (score ${pm.risk.score})`, sig.slice(0, 12).map(x => `${x.severity}: ${x.title}`));
      }
    }
    // Module 5: image integrity
    {
      // the report's figures report, else Module 5 run on its own for this manuscript, else the figures of the Word file
      // compared here (whole pictures used twice, as they are or mirrored)
      const block = r?.images?.summary ? r.images : imageCheck?.summary ? imageCheck : null;
      const im = block?.summary;
      const pics = figs.filter(f => f.n != null).reduce((a, f) => a + f.pics.length, 0);
      if (im) items['int-m5'] = ans(im.findings ? 'no' : 'yes', `Module 5${block === imageCheck ? ` (its own report${imageCheck.checkId ? ` #${imageCheck.checkId}` : ''})` : ''}: ${(block === r?.images && lines.images) || `${im.level}, ${im.findings} finding(s) in ${im.panels} panels`}`, (block.findings || []).slice(0, 10).map(f => `${f.level}: ${clip(f.description || f.title || f.category || '', 160)}`));
      else if (!hasFigs) items['int-m5'] = ans('na', 'The manuscript has no figures');
      else if (!pics) items['int-m5'] = Object.assign(ans('no', `The figures are not in the Word file and Module 5 was not run on them${r?.imagesNote ? ` (${clip(r.imagesNote, 100)})` : ''}: run Module 5 on the figure files`), { action: 'Run Module 5 (image integrity) on the figure files and explain or replace any figure it flags.' });
      else {
        const rep = await repeatedPictures(figs).catch(() => ({ checked: 0, pairs: [] }));
        items['int-m5'] = !rep.checked ? ans('no', 'The figures of the Word file could not be compared and Module 5 was not run on them: run Module 5 on the figure files')
          : ans(rep.pairs.length ? 'no' : 'yes', rep.pairs.length ? `${rep.pairs.length} picture(s) used in two figures (whole pictures compared in the Word file – no Module 5 report)` : `No picture is used in two figures (${rep.checked} picture(s) of the Word file compared whole, as they are and mirrored; panel-level checks – cropped, rotated, cloned areas – are Module 5’s)`, rep.pairs);
      }
    }
    // PJPS Scribe: spelling and grammar (the language areas of clarity and style are suggestions)
    {
      const fromReport = r?.language && !r.language.error && !r.language.pending && r.language.summary;
      const L = fromReport ? r.language : await own.language;
      const lg = L?.summary;
      if (!lg) items['int-scribe'] = ans('no', `PJPS Scribe could not read the manuscript${r?.language?.error ? ` (${clip(r.language.error, 100)})` : ''}: run it from PJPS Scribe`);
      else {
        // the examples: a list, or the Full Screening's per area (correctness first), with the misspelled words
        const exs = Array.isArray(L.examples) ? L.examples : ['correctness', 'clarity', 'style'].flatMap(a => L.examples?.[a] || []);
        const ex = [...(L.spelling || []).slice(0, 4).map(w => `Spelling: “${w.word}”${w.suggestions?.length ? ` → ${w.suggestions[0]}` : ''}${w.count > 1 ? ` (${w.count}×)` : ''}`),
          ...exs.slice(0, 6).map(x => clip(typeof x === 'string' ? x : `${x.title || x.message || ''}: “${x.text || x.original || ''}”${x.replacement || x.suggestion ? ` → ${x.replacement || x.suggestion}` : ''}`, 140))];
        items['int-scribe'] = ans(lg.spelling || lg.grammar ? 'no' : 'yes', `PJPS Scribe${fromReport ? '' : ' (run here on the manuscript – no Full Screening Report)'}: ${(fromReport && lines.language) || `language score ${lg.score}/100, ${lg.spelling} misspelled word(s), ${lg.grammar} grammar point(s)`}`, ex);
      }
    }
    // the Preliminary Review Sheet
    {
      const fromReport = r?.reviewSheet && !r.reviewSheet.error;
      const rs = fromReport ? r.reviewSheet : await own.review;
      if (!rs) items['int-review'] = ans('no', `The Preliminary Review Sheet could not be filled${r?.reviewSheet?.error ? ` (${clip(r.reviewSheet.error, 100)})` : ''}: fill it from the Preliminary Review Sheet page`);
      else {
        const no = (rs.items || []).filter(i => i.value === 'no');
        items['int-review'] = ans(no.length ? 'no' : 'yes', `Preliminary Review Sheet${fromReport ? '' : ' (filled here from the manuscript – no Full Screening Report)'}: ${(fromReport && lines.reviewSheet) || (no.length ? `${no.length} point(s) to correct` : 'nothing to correct')}`, no.map(i => `No: ${i.label}${i.evidence ? ` – ${clip(i.evidence, 120)}` : ''}`));
      }
    }
    // overall: the report's recommendation and every module above (no report: the modules worked out here, the scores
    // documented and within their limits)
    if (!r) {
      const mods = ['int-m1', 'int-m2', 'int-m3', 'int-m4', 'int-m5', 'int-scribe', 'int-review'];
      const noMods = mods.filter(k => items[k].value === 'no');
      const blocking = noMods.filter(k => !['int-m2', 'int-scribe', 'int-m3'].includes(k));
      const scoresOk = items.screening.value === 'yes';
      const okay = !blocking.length && scoresOk;
      items.integrity = ans(okay ? 'yes' : 'no', `No Full Screening Report of this manuscript (modules worked out from the manuscript): ${okay ? `satisfactory to proceed${noMods.length ? ` (${noMods.map(k => PARAMS[k][0].replace(/\s*\(.*$/, '')).join(', ')} to correct in proof)` : ''}` : 'concerns to resolve before the next step'}`,
        [...blocking.map(k => `${PARAMS[k][0]}: findings to resolve`), ...(scoresOk ? [] : [`Screening scores: ${items.screening.evidence}`]), ...noMods.filter(k => !blocking.includes(k)).map(k => `${PARAMS[k][0]}: to correct in proof`)]);
      if (!okay) items.integrity.action = 'Run the Full Screening of this manuscript and resolve every data integrity finding above before the manuscript proceeds.';
    } else {
      const sc = r.screening || {};
      const mods = ['int-m1', 'int-m2', 'int-m3', 'int-m4', 'int-m5', 'int-scribe', 'int-review'];
      const noMods = mods.filter(k => items[k].value === 'no');
      const pl = r.plagiarism?.summary?.level;
      const det = [sc.recommendationLabel && `Recommendation: ${sc.recommendationLabel}`, ...(sc.reasons || []).slice(0, 6), pl && `Similarity: ${{ good: 'acceptable', warn: 'to check', bad: 'high' }[pl] || pl}`,
        ...noMods.map(k => `${PARAMS[k][0]}: findings to resolve`)].filter(Boolean);
      // the editor's go-ahead: the report recommends proceeding and no module has strong findings (style and language
      // findings alone are corrected in proof)
      const blocking = noMods.filter(k => !['int-m2', 'int-scribe', 'int-m3'].includes(k));
      const okay = (!sc.recommendation || sc.recommendation === 'proceed') && !blocking.length && pl !== 'bad';
      items.integrity = ans(okay ? 'yes' : 'no', `Full Screening Report${r.meta?.manuscriptCode ? ` ${r.meta.manuscriptCode}` : ''}: ${okay ? `satisfactory to proceed${noMods.length ? ` (${noMods.map(k => PARAMS[k][0].replace(/\s*\(.*$/, '')).join(', ')} to correct in proof)` : ''}` : 'concerns to resolve before the next step'}`, det);
    }
  }

  const type = items._type;
  delete items._type;
  // where each point is in the manuscript (heading and page), for the Report
  const loc = locator({ body, S, docx, caps, tables, refsText, declStart, cells: cellLines });
  const parts = {};
  for (const k of uniq(Object.values(PARTS).flat())) parts[k] = loc.part(k);
  for (const [k, a] of Object.entries(items)) a.where = loc.item(k, a, parts);
  const sheet = {
    msNo: manuscriptNo || (String(filename).match(/(?:G\.?P|PJPS|MS)[-_\s.]*(\d{4,6})/i) || String(filename).match(/\b(\d{5})\b/) || [])[1] || '',
    version: versionOf(filename, version), title, filename, articleType: type, items, comments: '', parts, pages: docx ? docx.pages : 'estimated',
    // the tables read from the file, for the editor to review (a few rows of each)
    figures: figs,
    tables: tables.slice(0, 30).map(t => ({ number: t.number, supplementary: t.supplementary, caption: clip(t.caption, 300), footnote: clip(t.footnote, 500), size: [t.rows.length, Math.max(0, ...t.rows.map(r => r.length))], rows: t.rows.slice(0, 80).map(r => r.slice(0, 12).map(c => clip(c, 80))), ...(t.spans ? { spans: t.spans.slice(0, 80).map(r => r.slice(0, 12)) } : {}) })),
    sources: { docx: !!docx, doc: !docx && !!word, tables: tables.length, figureFiles: figures.length, checklists: checklists.map(c => c.name), supplements: supplements.map(s => s.name), screeningId: screening?.id || null,
      ai: ai?.model || abstractAi?.model || null, aiReadings: [ai && 'title, abstract, introduction, limitations', abstractAi && 'abstract vs methods and results', sectionsAi && 'results, discussion and conclusion'].filter(Boolean) },
    checkedAt: new Date().toISOString()
  };
  return finish(sheet);
}

/**
 * The places of the manuscript: part(key) -> "Results, p. 6" (the section's heading and the page it starts on);
 * item(key, answer, parts) -> the places of the passages its details quote (up to three), else of its parts. Pages are
 * Word's own when the file keeps its page layout, else about 450 words a page ("p. ~6").
 */
function locator({ body, S, docx, caps, tables, refsText, declStart, cells = new Set() }) {
  const key = s => String(s || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
  // the body's letters and digits, each with its place in the body
  let bk = '';
  const at = [];
  for (let i = 0; i < body.length; i++) { const c = body[i].toLowerCase(); if (/[\p{L}\p{N}]/u.test(c)) { bk += c; at.push(i); } }
  const paraKeys = docx ? docx.paras.map(p => key(p.text)) : null;
  const approx = !docx || docx.pages !== 'word';
  const pageAt = (snippet, pos) => {
    const k = key(snippet).slice(0, 40);
    if (docx && k.length >= 6) {
      let i = paraKeys.findIndex(p => p === k);
      if (i < 0) i = paraKeys.findIndex(p => p.includes(k));
      if (i >= 0 && docx.paras[i].page) return docx.paras[i].page;
    }
    // estimated from the words before it (an old Word file or a PDF; a Word passage not found paragraph by paragraph)
    if (pos == null || pos < 0) return null;
    return Math.floor(words(body.slice(0, pos)) / 450) + 1;
  };
  const pg = (snippet, pos) => { const p = pageAt(snippet, pos); return p ? `p. ${approx ? '~' : ''}${p}` : ''; };
  // the section heading and the subheading above a place ("Results – Antioxidant activity")
  const headingAt = pos => {
    const h = [...S.heads].filter(x => x.start <= pos).pop();
    if (!h) return pos < (S.heads[0]?.start ?? 400) ? 'Title page' : '';
    const main = clip(h.line.replace(/^\s*\d+(?:\.\d+)*\.?\s*/, '').trim(), 50);
    const lines = body.slice(h.start + h.line.length, pos).split('\n');
    // a subheading: a short line of words (not a table cell, a caption, a value or a sentence)
    const sub = [...lines].reverse().slice(1).find(l => {
      const t = l.trim();
      return t.length >= 4 && t.length <= 90 && !/[.:;,*]$/.test(t) && words(t) <= 12 && /^(?:\d+(?:\.\d+)*\.?\s+)?[A-Z]/.test(t) && /[A-Za-z]{3,}/.test(t)
        && !/^(?:fig(?:ure)?s?|table)\b/i.test(t) && !/\t|±|=|\d\s*%/.test(t) && !cells.has(t.replace(/\s+/g, ' ')) && (t.match(/\d/g) || []).length <= t.length / 4;
    });
    if (!sub) return main;
    const subT = clip(sub.trim().replace(/^\s*\d+(?:\.\d+)*\.?\s*/, ''), 50);
    // a declaration under the last section ("Acknowledgments") is a place of its own
    return /^(?:acknowledge?ments?|authors?['’]?\s*contributions?|funding|conflicts? of interest|competing interests?|data availability|ethic|declarations?)/i.test(subT) ? subT : `${main} – ${subT}`;
  };
  const posOf = snippet => {
    const k = key(snippet).slice(0, 40);
    if (k.length < 6) return -1;
    const i = bk.indexOf(k);
    return i >= 0 ? at[i] : -1;
  };
  const place = snippet => {
    const pos = posOf(snippet);
    if (pos < 0) { const p = docx ? pageAt(snippet, null) : null; return p ? `p. ${approx ? '~' : ''}${p}` : ''; }
    return [headingAt(pos), pg(snippet, pos)].filter(Boolean).join(', ');
  };
  const PART_LABEL = { title: 'Title page', abstract: 'Abstract', keywords: 'Keywords', introduction: 'Introduction', methods: 'Materials and Methods', results: 'Results', discussion: 'Discussion', conclusion: 'Conclusion', declarations: 'Declarations', references: 'References', figures: 'Figure legends', tables: 'Tables' };
  const part = k => {
    if (k === 'title') return `Title page, p. ${approx && docx ? '~' : ''}1`;
    if (k === 'figures') { const c = caps[0]; return c ? `Figure legends (Fig. ${c.n}${caps.length > 1 ? `–${caps[caps.length - 1].n}` : ''}), ${pg(c.text, body.indexOf(c.text))}`.replace(/, $/, '') : PART_LABEL.figures; }
    if (k === 'tables') { const t = tables.find(x => x.caption); return t ? `${clip(t.caption.match(/^Table\s*S?\s*\d+/i)?.[0] || 'Tables', 20)}${tables.length > 1 ? ' and the other tables' : ''}, ${pg(t.caption, body.indexOf(t.caption))}`.replace(/, $/, '') : PART_LABEL.tables; }
    if (k === 'references') { const first = String(refsText || '').trim().split('\n')[0] || ''; const p = pageAt(first, null); return `References${p ? `, p. ${approx ? '~' : ''}${p}` : ''}`; }
    if (k === 'declarations') { const m = body.match(declStart); return m ? `${clip(m[0].trim(), 40)}, ${pg(m[0].trim(), m.index)}`.replace(/, $/, '') : 'Declarations'; }
    const h = S.at(k);
    if (!h && k === 'conclusion' && S.at('discussion')) return `${part('discussion').replace(/,.*$/, '')} (its end)`;
    if (!h) return PART_LABEL[k] || k;
    return `${clip(h.line.replace(/^\s*\d+(?:\.\d+)*\.?\s*/, '').trim(), 50)}, ${pg(h.line, h.start)}`.replace(/, $/, '');
  };
  const item = (k, a, parts) => {
    // the passages the details quote (“…”), placed one by one
    const qs = [];
    for (const d of [a.evidence, ...(a.details || [])].slice(0, 8)) for (const m of String(d || '').matchAll(/“([^”]{8,})”/g)) qs.push(m[1].replace(/…$/, ''));
    const found = uniq(qs.slice(0, 6).map(place).filter(Boolean)).slice(0, 3);
    const own = (PARTS[k] || []).map(p => parts[p]).filter(Boolean);
    // a cross-section point names both sides even when only one is quoted
    if (found.length) return uniq([...found, ...(own.length > 1 ? own.filter(o => !found.some(f => f.split(',')[0].split(' – ')[0] === o.split(',')[0])) : [])]).slice(0, 4).join('; ');
    if (own.length) return own.join('; ');
    if (LOCATED_IN[k]) return LOCATED_IN[k];
    if (/^(?:int-|integrity$)/.test(k) || k === 'screening') return 'Full Screening Report';
    if (/^(?:chk-|reporting-checklist)/.test(k)) return k === 'chk-ethics' ? parts.declarations || 'Declarations' : 'Reporting checklist (attached file)';
    return 'Whole manuscript';
  };
  return { part, item, place };
}

/** The part of the manuscript a point belongs to, for the Report's order: the first place it was found in ("Results,
 * p. 6": the Results), else the parts it is about */
const WHERE_PART = [[/^Title page/i, 'title'], [/^Abstract/i, 'abstract'], [/^Key ?words/i, 'keywords'], [/^(?:Introduction|Background)/i, 'introduction'], [/Method|^Experimental/i, 'methods'],
  [/^Results/i, 'results'], [/^Figure|^Fig\b/i, 'figures'], [/^Table/i, 'tables'], [/^Discussion/i, 'discussion'], [/^Conclusion/i, 'conclusion'],
  [/^(?:Acknowledg|Authors?|Funding|Conflicts?|Competing|Data availability|Ethic|Declarations?)/i, 'declarations'], [/^References/i, 'references']];
const partOf = (k, where = '') => {
  const first = String(where || '').split(';')[0].trim();
  const hit = first && WHERE_PART.find(([re]) => re.test(first));
  if (hit && !/^(?:int-|integrity$)/.test(k)) return hit[1];
  return (PARTS[k]?.[0]) || (/^(?:chk-|reporting-checklist)/.test(k) ? 'checklist' : /^(?:int-|integrity$)/.test(k) || k === 'screening' ? 'screening' : 'whole');
};

/**
 * The Report: every point answered No, with its parameter, what is not compliant, where (heading and page) and what to
 * change, in the manuscript's order (Title, Abstract, Introduction, Methods, Results, Discussion, Conclusion ...)
 */
function reportOf(sheet) {
  const rows = [];
  ITEMS.forEach((it, i) => {
    const a = sheet.items[it.key];
    if (!a || a.value !== 'no') return;
    const changed = a.auto !== 'no';
    const finding = a.note ? a.note : changed ? 'Marked No by the editor' : [a.evidence, ...(a.details || []).slice(0, 4)].filter(Boolean).join(' • ');
    rows.push({ key: it.key, order: [PART_ORDER.indexOf(partOf(it.key, a.where)), i], parameter: PARAMS[it.key]?.[0] || it.label, section: SECTIONS.find(s => s[0] === it.section)?.[1] || '',
      finding: clip(finding, 900), location: a.where || (PARTS[it.key] || []).map(p => sheet.parts?.[p]).filter(Boolean).join('; ') || 'Whole manuscript', action: (!changed && a.action) || FIX[it.key] || 'Correct as noted.' });
  });
  rows.sort((x, y) => x.order[0] - y.order[0] || x.order[1] - y.order[1]);
  return rows.map(({ order, ...r }, k) => ({ n: k + 1, ...r }));
}

/** The counts, the outcome and the Report, after any answer changed */
function finish(sheet) {
  // (a checklist saved before 18 Dec 2026 keeps the old wording: made plain here, the editor's own notes left as typed)
  for (const a of Object.values(sheet.items || {})) {
    if (!a) continue;
    if (a.evidence) a.evidence = plain(a.evidence);
    if (Array.isArray(a.details)) a.details = a.details.map(plain);
    if (a.action) a.action = plain(a.action);
  }
  // (a checklist saved before a point was added is counted on the points it has)
  const v = ITEMS.filter(i => sheet.items[i.key]).map(i => sheet.items[i.key].value ?? null);
  const s = { yes: v.filter(x => x === 'yes').length, no: v.filter(x => x === 'no').length, na: v.filter(x => x === 'na').length, open: v.filter(x => x == null).length, total: v.length };
  sheet.summary = s;
  sheet.outcome = s.no ? 'corrections' : s.open ? 'to-check' : 'ready';
  sheet.report = reportOf(sheet);
  return sheet;
}

/** The editor's changes: { items: { key: 'yes'|'no'|'na'|null }, msNo, title, comments, notes: { key: text } } */
function applyEdits(sheet, e = {}) {
  for (const [k, val] of Object.entries(e.items || {})) if (sheet.items[k] && ['yes', 'no', 'na', null].includes(val)) sheet.items[k].value = val;
  for (const [k, val] of Object.entries(e.notes || {})) if (sheet.items[k]) sheet.items[k].note = String(val || '').slice(0, 1000);
  if (e.msNo !== undefined) sheet.msNo = String(e.msNo).slice(0, 40);
  if (e.version !== undefined) sheet.version = String(e.version).slice(0, 20);
  if (e.title !== undefined) sheet.title = String(e.title).slice(0, 400);
  if (e.comments !== undefined) sheet.comments = String(e.comments).slice(0, 4000);
  return finish(sheet);
}

// ------------------------------------------------------------------ the journal's Word form, filled

const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const run = (t, { bold = false, size = 20 } = {}) => `<w:r><w:rPr>${bold ? '<w:b/>' : ''}<w:sz w:val="${size}"/></w:rPr><w:t xml:space="preserve">${esc(t)}</w:t></w:r>`;
const para = (t, o) => `<w:p>${run(t, o)}</w:p>`;

const TBL_RE = /<w:tbl>[\s\S]*?<\/w:tbl>/, TR_RE = /<w:tr[ >][\s\S]*?<\/w:tr>/g, TC_RE = /<w:tc>[\s\S]*?<\/w:tc>/g;
const textOf = x => (x.match(/<w:t(?:\s[^>]*)?>[^<]*/g) || []).map(t => t.replace(/<w:t[^>]*>/, '')).join('');
/** A copy of a form row with the text of its cell c replaced (a section name or a question the printed form lacks) */
function withText(tr, c, text) {
  tr = tr.replace(/\s(?:w14:paraId|w14:textId)="[^"]*"/g, '');
  const cell = (tr.match(TC_RE) || [])[c];
  const runs = cell.match(/<w:r[ >][\s\S]*?<\/w:r>/g) || [];
  const rPr = (runs[0]?.match(/<w:rPr>[\s\S]*?<\/w:rPr>/) || [''])[0];
  let done = false;
  const newCell = cell.replace(/<w:r[ >][\s\S]*?<\/w:r>/g, () => (done ? '' : (done = true, `<w:r>${rPr}<w:t xml:space="preserve">${esc(text)}</w:t></w:r>`)));
  return tr.replace(cell, newCell);
}

/** A form cell with its text set (its paragraph and run formatting kept; "DD-MM-YYYY" and other text replaced) */
function setCell(cell, text, { bold = null } = {}) {
  const runs = cell.match(/<w:r[ >][\s\S]*?<\/w:r>/g) || [];
  // the run's own formatting, else the paragraph mark's
  let rPr = runs[0]?.match(/<w:rPr>[\s\S]*?<\/w:rPr>/)?.[0] || cell.match(/<w:pPr>[\s\S]*?(<w:rPr>[\s\S]*?<\/w:rPr>)[\s\S]*?<\/w:pPr>/)?.[1] || '';
  if (bold === false) rPr = rPr.replace(/<w:b\/>|<w:bCs\/>/g, '');
  const run1 = `<w:r>${rPr}<w:t xml:space="preserve">${esc(text)}</w:t></w:r>`;
  if (runs.length) { let done = false; return cell.replace(/<w:r[ >][\s\S]*?<\/w:r>/g, () => (done ? '' : (done = true, run1))); }
  return /<w:p\b[^>]*\/>/.test(cell) ? cell.replace(/<w:p\b([^>]*)\/>/, `<w:p$1>${run1}</w:p>`) : cell.replace(/<\/w:p>/, `${run1}</w:p>`);
}

/** The Report as a Word table: S. No., Parameter, Non-Compliance, Location (Heading & page No.), Corrective Action */
function reportTable(rows) {
  const W = [600, 1900, 3200, 1800, 2490];
  const border = '<w:tblBorders>' + ['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map(s => `<w:${s} w:val="single" w:sz="4" w:space="0" w:color="000000"/>`).join('') + '</w:tblBorders>';
  const tc = (t, w, { head = false } = {}) => `<w:tc><w:tcPr><w:tcW w:w="${w}" w:type="dxa"/>${head ? '<w:shd w:val="clear" w:color="auto" w:fill="D9D9D9"/>' : ''}<w:vAlign w:val="${head ? 'center' : 'top'}"/></w:tcPr><w:p><w:pPr>${head ? '<w:jc w:val="center"/>' : ''}<w:spacing w:before="20" w:after="20"/></w:pPr>${run(t, { bold: head, size: head ? 20 : 18 })}</w:p></w:tc>`;
  const tr = (cells, head) => `<w:tr>${head ? '<w:trPr><w:tblHeader/></w:trPr>' : ''}${cells.map((c, i) => tc(c, W[i], { head })).join('')}</w:tr>`;
  const head = tr(['S. No.', 'Parameter', 'Non-Compliance', 'Location (Heading & page No.)', 'Corrective Action'], true);
  const body = rows.length ? rows.map(r => tr([String(r.n), r.parameter, r.finding, r.location, r.action])).join('') : tr(['—', 'No point is answered No', '—', '—', '—']);
  return `<w:tbl><w:tblPr><w:tblW w:w="9990" w:type="dxa"/><w:tblInd w:w="-185" w:type="dxa"/>${border}<w:tblLayout w:type="fixed"/></w:tblPr><w:tblGrid>${W.map(w => `<w:gridCol w:w="${w}"/>`).join('')}</w:tblGrid>${head}${body}</w:tbl>`;
}

async function toDocx(sheet) {
  if (!sheet.report) finish(sheet);
  const z = await JSZip.loadAsync(fs.readFileSync(TEMPLATE));
  let xml = await z.file('word/document.xml').async('string');
  const tbls = xml.match(/<w:tbl>[\s\S]*?<\/w:tbl>/g) || [];
  const s = sheet.summary;
  // the form's head: MS No, Version Number, Title, Date and the Yes / No / NA counts
  const headTbl = tbls.find(t => /MS No:/.test(textOf(t)));
  if (headTbl) {
    const date = new Date(sheet.updatedAt || sheet.checkedAt || Date.now());
    const dd = `${String(date.getDate()).padStart(2, '0')}-${String(date.getMonth() + 1).padStart(2, '0')}-${date.getFullYear()}`;
    const VALUES = { 'MS No:': sheet.msNo || '', 'Version Number:': sheet.version || '', 'Title:': sheet.title || '', 'Date:': dd, 'Yes:': String(s.yes), 'No:': String(s.no), 'NA:': String(s.na) };
    let filled = headTbl;
    for (const tr of headTbl.match(TR_RE) || []) {
      const cells = tr.match(TC_RE) || [];
      let row = tr;
      cells.forEach((c, i) => {
        const v = VALUES[textOf(c).trim()];
        if (v != null && cells[i + 1]) row = row.replace(cells[i + 1], setCell(cells[i + 1], v, { bold: false }));
      });
      filled = filled.replace(tr, row);
    }
    xml = xml.replace(headTbl, filled);
  }
  // the checklist: its section rows by their name, its question rows in the order of FORM_KEYS, a tick in Yes, No or NA
  const tbl = (xml.match(/<w:tbl>[\s\S]*?<\/w:tbl>/g) || []).find(t => /Item checklist/.test(textOf(t))) || xml.match(TBL_RE)[0];
  const rows = tbl.match(TR_RE);
  const head0 = rows[0];
  const secRows = new Map(), itemRows = new Map();
  let k = 0;
  for (const tr of rows.slice(1)) {
    const cells = tr.match(TC_RE) || [];
    if (cells.length === 5 && /<w:numPr>/.test(tr)) itemRows.set(FORM_KEYS[k++], tr);
    else if (cells.length === 1) secRows.set(textOf(tr).trim().toLowerCase(), tr);
  }
  const sectionModel = [...secRows.values()][0], itemModel = itemRows.get(FORM_KEYS[0]);
  const mark = '<w:r><w:rPr><w:b/><w:sz w:val="22"/></w:rPr><w:t>✓</w:t></w:r>';
  const out = [head0];
  for (const [, label, list] of SECTIONS) {
    out.push(secRows.get(label.toLowerCase()) || withText(sectionModel, 0, label));
    for (const [key, q] of list) {
      const tr = itemRows.get(key) || withText(itemModel, 1, q);
      const col = { yes: 2, no: 3, na: 4 }[sheet.items[key]?.value];
      if (col == null) { out.push(tr); continue; }
      const cell = (tr.match(TC_RE) || [])[col];
      // the mark in the cell's paragraph (centred), keeping the cell's own properties
      const newCell = /<w:p\b[^>]*\/>/.test(cell) ? cell.replace(/<w:p\b([^>]*)\/>/, `<w:p$1><w:pPr><w:jc w:val="center"/></w:pPr>${mark}</w:p>`) : cell.replace(/<\/w:p>/, `${mark}</w:p>`);
      out.push(tr.replace(cell, newCell));
    }
  }
  const filled = tbl.replace(rows.join(''), out.join(''));
  // after the checklist: the Report (every No), then the findings of each point, the figures and tables read
  const report = [para('', { size: 20 }), para('Report', { bold: true, size: 24 }), reportTable(sheet.report || []),
    para('Notes: the Report compiles all items marked "No" in the Checklist, with each identified error and the change required to resolve it (Corrective Action: only what must change for the parameter to move from No to Yes). For cross-section checks both locations are listed. Page numbers are those of the manuscript file' + (sheet.pages === 'word' ? '' : ' (about, “p. ~n”: the file does not keep its page layout)') + '.', { size: 16 })];
  const findings = [para('Findings', { bold: true, size: 24 }), para(`Checked ${new Date(sheet.checkedAt).toISOString().slice(0, 10)} · ${s.yes} Yes, ${s.no} No, ${s.na} NA${s.open ? `, ${s.open} to check by the editor` : ''}`, { size: 18 })];
  let n = 0;
  for (const [, label, list] of SECTIONS) {
    for (const [key, q] of list) {
      n++;
      const a = sheet.items[key];
      if (!a) continue;
      const v = a.value === 'yes' ? 'Yes' : a.value === 'no' ? 'No' : a.value === 'na' ? 'NA' : 'To check';
      findings.push(para(`${n}. ${label} – ${clip(q, 120)}: ${v}`, { bold: true, size: 20 }));
      if (a.evidence) findings.push(para(a.evidence, { size: 18 }));
      for (const d of (a.value === 'no' || key === 'novelty' ? a.details : a.details.slice(0, 3)) || []) findings.push(para(`• ${d}`, { size: 18 }));
      if (a.value === 'no' && a.where) findings.push(para(`Location: ${a.where}`, { size: 18 }));
      if (a.note) findings.push(para(`Editor: ${a.note}`, { size: 18 }));
    }
  }
  if (sheet.figures?.length) {
    findings.push(para('Figures in the Word file', { bold: true, size: 22 }));
    for (const f of sheet.figures) findings.push(para(`${f.n == null ? 'Pictures near no figure caption' : clip(f.caption, 160)} – ${f.pics.length ? f.pics.map(p => `${p.name} (${p.format}${p.width ? `, ${p.width}×${p.height}px` : ''}${p.dpi ? `, ${p.dpi} dpi` : ''})`).join('; ') : 'no picture found at this caption'}`, { size: 18 }));
  }
  if (sheet.tables?.length) {
    findings.push(para('Tables read from the manuscript', { bold: true, size: 22 }));
    for (const t of sheet.tables) findings.push(para(`${t.caption || '(no title)'} – ${t.size[0]} rows × ${t.size[1]} columns${t.footnote ? `; footnote: ${clip(t.footnote, 200)}` : '; no footnote'}`, { size: 18 }));
  }
  if (sheet.comments) findings.push(para('Comments', { bold: true, size: 22 }), para(sheet.comments, { size: 20 }));
  xml = xml.replace(tbl, `${filled}${report.join('')}${findings.join('')}`);
  z.file('word/document.xml', xml);
  return z.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}

module.exports = { analyse, finish, applyEdits, toDocx, readDocx, SECTIONS, ITEMS, PARAMS, FIX, _readFigures: readFigures, _figureChecks: figureChecks, _readChart: readChart, _tableArithmetic: tableArithmetic };
