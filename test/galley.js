// test/galley.js - the Galley Proof Checklist end to end on the web edition (in-memory database): a Word manuscript with
// planted faults (capital P, plain "et al.", back-to-back brackets, figures cited out of order, a missing declaration,
// keywords out of order, a supplier without its country, software without its version) is uploaded; each fault must be
// answered No with its place, the parts that are right Yes; the editor's change is saved and the Word form comes back
// with the answers ticked. No AI and no paid service. Run: node test/galley.js
process.env.PGLITE_DIR = 'memory://';
process.env.ADMIN_EMAIL = 'admin@test.local';
process.env.ADMIN_PASSWORD = 'admin-pass-123';
process.env.PORT = '0';
process.env.CLOUDFLARE_AI_TOKEN = ''; // the rules answer (empty, not deleted: .env would fill it back in)
process.env.GALLEY_NOVELTY = 'off'; // no literature search: the novelty point is left to the editor
process.env.R2_BUCKET = ''; // figure thumbnails kept in the checklist, never written to the live R2 bucket
delete process.env.APP_MODE;
delete process.env.DATABASE_URL;
const assert = require('assert');
const JSZip = require('jszip');
const { Document, Packer, Paragraph, TextRun, Table, TableRow, TableCell, ImageRun } = require('docx');

const ok = m => console.log(`  ✓ ${m}`);
const p = (...runs) => new Paragraph({ children: runs.map(r => (typeof r === 'string' ? new TextRun(r) : new TextRun(r))) });
const cell = t => new TableCell({ children: [new Paragraph(t)] });

async function manuscript() {
  const doc = new Document({ sections: [{ children: [
    p('Protective effect of Nigella sativa oil against paracetamol-induced liver injury in rats'),
    p('Ayesha Khan1, Bilal Ahmed2'),
    p('1Department of Pharmacology, Faculty of Pharmacy, University of Karachi, Karachi, Pakistan'),
    p('2Department of Pharmaceutics, Faculty of Pharmacy, University of Karachi, Karachi, Pakistan'),
    p('*Corresponding author: ayesha.khan@uok.edu.pk'),
    p('Abstract'),
    p('Background: Paracetamol overdose damages the liver. Objectives: To test Nigella sativa oil against this injury in rats. Methods: Rats received paracetamol with or without the oil for 14 days and liver enzymes were measured. Results: The oil lowered alanine aminotransferase to 45.2 U/L from 88.7 U/L and raised glutathione by 32.5%. Conclusion: Nigella sativa oil protected the rat liver against paracetamol.'),
    p('Keywords: Nigella sativa; antioxidant; Paracetamol; Liver'),
    p('Introduction'),
    p('Paracetamol is a widely used analgesic, and its overdose causes liver injury through oxidative stress (Smith ', { text: 'et al.', italics: true }, ', 2020). However, the protective effect of Nigella sativa oil remains unclear in this model (Jones et al., 2021). The present study aimed to evaluate the hepatoprotective effect of the oil.'),
    p('Materials and Methods'),
    p('Paracetamol (purity 99%) was purchased from Sigma-Aldrich (St. Louis) and dissolved in 10 ml of saline. ', { text: 'Nigella sativa', italics: true }, ' oil was obtained from a local market. Animals were treated as approved by the institutional ethics committee.'),
    p('Data were analysed with SPSS (IBM Corp., Armonk, NY, USA) using one-way ANOVA followed by Tukey test.'),
    p('Results'),
    p('Alanine aminotransferase fell to 45.2 U/L (Table 1) (P < 0.05) and glutathione rose by 32.5% (Fig. 2). Liver sections are shown in Fig. 1. We observed less necrosis.'),
    p('Table 1. Liver enzymes of the groups'),
    new Table({ rows: [
      new TableRow({ children: ['Parameter', 'Control', 'Paracetamol', 'Oil + paracetamol'].map(cell) }),
      new TableRow({ children: ['ALT (U/L)', '40.12 ± 2.1', '88.7 ± 3.25', '45.2 ± 2.0'].map(cell) }),
      new TableRow({ children: ['AST (U/L)', '60.1 ± 3.0', '120.5 ± 4.2', '70.3 ± 2.8*'].map(cell) })
    ] }),
    p('Values are mean ± SD (n = 6). *p < 0.05 compared with paracetamol (one-way ANOVA, Tukey test). ALT: alanine aminotransferase; AST: aspartate aminotransferase.'),
    p('Fig. 1. Liver sections of the groups stained with H&E, magnification 400×, scale bar 50 µm.'),
    p('Fig. 2. Glutathione levels of the groups; values are mean ± SD (n = 6); *p < 0.05 compared with paracetamol (one-way ANOVA, Tukey test).'),
    p('Discussion'),
    p('The oil protected the liver, as reported for other seed oils (Ali et al., 2019). A limitation of this study is the single dose; future studies should test several doses.'),
    p('Acknowledgments'), p('We thank the animal house staff.'),
    p('Authors’ contributions'), p('AK designed the study; BA did the experiments.'),
    p('Funding'), p('None.'),
    p('Data availability statement'), p('Data are available from the corresponding author.'),
    p('Ethical approval'), p('Approved by the institutional ethics committee (No. 12/2024).'),
    p('References'),
    p('Ali A, Khan B and Raza C (2019). Seed oils and the liver. Journal of Ethnopharmacology, 230(2): 10-15.'),
    p('Jones D, Smith E and Lee F (2021). Nigella sativa in liver disease. Pak. J. Pharm. Sci., 34(1): 100-106.'),
    p('Smith G, Brown H and Green I (2020). Paracetamol hepatotoxicity. Toxicol. Lett., 320(4): 50-58.')
  ] }] });
  return Packer.toBuffer(doc);
}

/** An ARRIVE checklist as authors send it: a table of items with their locations; one “Not reported”, one bare NA,
 * two sub-items answered together */
async function arriveChecklist() {
  const row = cells => new TableRow({ children: cells.map(cell) });
  const doc = new Document({ sections: [{ children: [p('ARRIVE 2.0 checklist'), new Table({ rows: [
    row(['Item', 'Recommendation', 'Location in the manuscript']),
    row(['1', 'Study design', 'Materials and Methods; page 2: “Animals were treated as approved by the institutional ethics committee.”']),
    row(['2a,b', 'Sample size', 'Materials and Methods; page 2']),
    row(['3', 'Inclusion and exclusion criteria', 'Not reported']),
    row(['4', 'Randomisation', 'NA']),
    row(['5', 'Blinding', 'Not applicable because the outcome was measured by an automated analyser, not by an observer.'])
  ] })] }] });
  return Packer.toBuffer(doc);
}

// A correct manuscript written the ways the first checklists misread (2-3 Dec 2026): each point must be answered Yes or
// NA, not No. The corresponding author's address after the Introduction's first paragraph (a title-page footnote in the
// Word file), letter affiliation marks, an abbreviation spelled out in the abstract, gene names, "(see table 1)",
// "Supplementary Figure 1", a supplier's place at its first mention only, R named before the statistics software, a
// paragraph of text after a table, a figure of structures (no statistics to state), "lack of fit" in the Discussion,
// a "Limitations" paragraph before the Conclusion, "Author’s contributions", isolates from patients.
async function wellWritten() {
  const doc = new Document({ sections: [{ children: [
    p('Tamoxifen lowers lipopolysaccharide-induced TRIM29 expression in macrophages'),
    p('Ali Raza a, Sana Khan b*'),
    p('a Department of Pharmacology, Faculty of Pharmacy, University of Karachi, Karachi, Pakistan'),
    p('b Department of Microbiology, Faculty of Science, University of Karachi, Karachi, Pakistan'),
    p('Abstract'),
    p('Background: Lipopolysaccharide (LPS) drives macrophage inflammation. Objectives: To test tamoxifen against LPS. Methods: Macrophages were exposed to LPS with or without tamoxifen. Results: Tamoxifen lowered TRIM29 to 45.2% of control. Conclusion: Tamoxifen dampened the LPS response.'),
    p('Keywords: Inflammation; Lipopolysaccharide; Macrophage; Tamoxifen'),
    p('Introduction'),
    p('Macrophages respond to LPS by expressing TRIM29 (Wang ', { text: 'et al.', italics: true }, ', 2020). The effect of tamoxifen on this response has not been thoroughly evaluated in macrophages. This study therefore combined expression assays and isolate testing to evaluate whether tamoxifen lowers TRIM29.'),
    p('*Corresponding author: e-mail: sana.khan@uok.edu.pk'),
    p('Materials and Methods'),
    p('Tamoxifen (purity 99%, CAS 10540-29-1) and LPS were purchased from Sigma-Aldrich (St. Louis, MO, USA). Antibodies were diluted 1:1000 (Sigma-Aldrich, Cat# T5648). Bacterial isolates were collected from clinical laboratories; only one isolate per patient was included.'),
    p('Gene lists were prepared with R software.'),
    p('Statistical analysis'),
    p('Data were analysed with GraphPad Prism 9.0 (GraphPad Software, San Diego, CA, USA) using one-way ANOVA.'),
    p('Results'),
    p('TRIM29 fell to 45.2% of control (see table 1). Supplementary Figure 1 shows the gating. The structures are shown in Fig. 1.'),
    p('Table 1. TRIM29 expression in the groups'),
    new Table({ rows: [
      new TableRow({ children: ['Group', 'TRIM29 (% of control)'].map(cell) }),
      new TableRow({ children: ['Control', '100.0 ± 2.1'].map(cell) }),
      new TableRow({ children: ['LPS', '180.3 ± 4.2'].map(cell) }),
      new TableRow({ children: ['LPS + tamoxifen', '45.2 ± 1.9*'].map(cell) })
    ] }),
    p('Values are mean ± SD (n = 6). *p < 0.05 compared with LPS (one-way ANOVA, Tukey test). LPS: lipopolysaccharide; TRIM29: tripartite motif-containing protein 29.'),
    p('Docking against the receptor revealed a deep pocket near the binding site summarised in Table 1 and the modelling output files.'),
    p('Fig. 1. Chemical structures of tamoxifen and its metabolite.'),
    p('Discussion'),
    p('Tamoxifen lowered TRIM29, as reported for other modulators (Ali ', { text: 'et al.', italics: true }, ', 2019). The model showed no lack of fit across the tested range.'),
    p('Limitations of the study'),
    p('A limitation of this study is the use of a single cell type. Future studies should test primary macrophages.'),
    p('Conclusion'), p('Tamoxifen dampened the macrophage response to LPS.'),
    p('Acknowledgments'), p('None.'),
    p('Author’s contributions'), p('AR did the experiments; SK designed the study.'),
    p('Funding'), p('None.'), p('Conflict of interest'), p('None.'),
    p('Data availability statement'), p('Data are available on request.'),
    p('Ethical approval'), p('Not required for isolates (approved by the institutional ethics committee, No. 3/2026).'),
    p('References'),
    p('Ali A, Khan B and Raza C (2019). Seed oils and macrophages. J. Ethnopharmacol., 230(2): 10-15.'),
    p('Wang D, Smith E and Lee F (2020). TRIM29 in inflammation. Front. Immunol., 11(1): 100-106.')
  ] }] });
  return Packer.toBuffer(doc);
}

/** Written as G.P-15809 (4 Dec 2026): "et al" italic through a character style with the full stop upright, figures as
 * pictures above their captions, a primer table titled "Primer design." and footnotes that do not spell out the study's
 * own genes (in the title) */
async function styledManuscript() {
  const sharp = require('sharp');
  const png = await sharp({ create: { width: 1200, height: 800, channels: 3, background: '#7a9cc6' } }).png().toBuffer();
  const pic = () => new Paragraph({ children: [new ImageRun({ type: 'png', data: png, transformation: { width: 480, height: 320 } })] });
  const cite = (who, year) => [new TextRun(` (${who} `), new TextRun({ text: 'et al', style: 'CiteItalic' }), new TextRun(`., ${year})`)];
  const doc = new Document({
    styles: { characterStyles: [{ id: 'CiteItalic', name: 'Cite Italic', run: { italics: true } }] },
    sections: [{ children: [
      p('Regulatory effect of CCBE1 on the expression of SLP-2 in papillary thyroid carcinoma'),
      p('Lina Zhou1, Wei Chen2'),
      p('1Department of Thyroid Surgery, Second Hospital of Jiaxing, Jiaxing, China'),
      p('2Medical College of Qinghai University, Xining, China'),
      p('*Corresponding author: lina.zhou@jxhospital.cn'),
      p('Abstract'),
      p('Background: Stomatin-like protein 2 (SLP-2) and collagen and calcium-binding EGF domain 1 (CCBE1) are raised in papillary thyroid carcinoma (PTC). Objectives: To study their link. Methods: Tissues of 52 patients were stained. Results: SLP-2 correlated with CCBE1 (r = 0.751). Conclusion: SLP-2 regulates CCBE1 in PTC.'),
      p('Keywords: CCBE1; Papillary thyroid carcinoma; SLP-2'),
      p('Introduction'),
      new Paragraph({ children: [new TextRun('Thyroid cancer has risen in recent decades'), ...cite('Zhao', 2025), new TextRun('. The role of SLP-2 remains unclear'), ...cite('Liu', 2026), new TextRun('. This study aimed to evaluate SLP-2 in PTC.')] }),
      p('Results'),
      p('Primers are listed in Table 1 and the staining in Fig. 1; SLP-2 correlated with CCBE1 in PTC (r = 0.751; Table 2), as shown in Fig. 2.'),
      p('Table 1: Primer design.'),
      new Table({ rows: [
        new TableRow({ children: ['Target gene', 'Forward primer (5′–3′)', 'Reverse primer (5′–3′)'].map(cell) }),
        new TableRow({ children: ['CCBE1', 'AGGTCCACGACACCAGT', 'GATGTCGCTATTAGTGATT'].map(cell) }),
        new TableRow({ children: ['SLP-2', 'TCTCACACGACTCCAGT', 'GCTTAGCGGGTCACTATATT'].map(cell) })
      ] }),
      p('Table 2: Correlation of SLP-2 and CCBE1 expression in PTC'),
      new Table({ rows: [
        new TableRow({ children: ['Tissue', 'N', 'r (Spearman)', 'p value'].map(cell) }),
        new TableRow({ children: ['PTC tissue', '52', '0.751', '< 0.001'].map(cell) }),
        new TableRow({ children: ['Adjacent tissue', '52', '0.874', '< 0.001'].map(cell) })
      ] }),
      p('Note: Spearman rank correlation; p < 0.05 was considered significant.'),
      pic(),
      p('Fig. 1: Staining of SLP-2 and CCBE1 in PTC tissues, magnification 200×, scale bar 50 µm.'),
      pic(), pic(),
      p('Fig. 2: Expression of SLP-2 and CCBE1 in PTC (A) and adjacent tissue (B).'),
      p('Discussion'),
      p('SLP-2 regulates CCBE1, as reported for other carcinomas. A limitation of this study is its sample size; future studies should test animal models.'),
      p('References'),
      p('Liu A, Qin B and Wu C (2026). SLP-2 in thyroid cancer. Thyroid, 36(2): 10-15.'),
      p('Zhao D, Li E and Sun F (2025). Thyroid cancer incidence. Lancet Diabetes Endocrinol., 13(1): 100-106.')
    ] }]
  });
  return Packer.toBuffer(doc);
}

/** Written as the isofraxidin G.P (8 Dec 2026): a native Word chart for Fig. 1, Results quoting values after "Table 1
 * shows", a book chapter and a book in the references */
async function chartManuscript() {
  const doc = new Document({ sections: [{ children: [
    p('Ultrasound-assisted enzymatic extraction of isofraxidin from Acanthopanax senticosus'),
    p('Hua Li1, Wei Wang1'),
    p('1College of Pharmacy, Harbin University of Commerce, Harbin, China'),
    p('*Corresponding author: hua.li@hrbcu.edu.cn'),
    p('Abstract'),
    p('Background: Isofraxidin is a coumarin of Acanthopanax senticosus. Objectives: To optimise its extraction. Methods: Solvents and ultrasound were compared. Results: Ethanol gave the highest rate. Conclusion: The method is efficient.'),
    p('Keywords: Extraction; Isofraxidin; Ultrasound'),
    p('Introduction'),
    p('Isofraxidin protects against atherosclerosis (Li et al., 2019). Ultrasound speeds extraction (Wang, 2020). This study aimed to optimise the extraction.'),
    p('Results'),
    p('The extraction rate with ethanol was 4.52% and with methanol 3.10% (Fig. 1). Water gave 2.95% (Fig. 1). Table 1 shows that the optimum rate was 5.83% at 60 °C and 5.21% at 50 °C.'),
    p('[[CHART]]'),
    p('Fig. 1: Effect of extraction solvents on the extraction rate of isofraxidin. Data are mean ± SD (n = 3).'),
    p('Table 1: Extraction rate at each temperature'),
    new Table({ rows: [
      new TableRow({ children: ['Temperature (°C)', 'Extraction rate (%)'].map(cell) }),
      new TableRow({ children: ['50', '5.21'].map(cell) }),
      new TableRow({ children: ['60', '5.83'].map(cell) })
    ] }),
    p('Discussion'),
    p('Ethanol dissolves coumarins best. A limitation is the single plant source; future studies should test other species.'),
    p('References'),
    p('Kumar A and Sharma B (2019). Ultrasound pretreatment of biomass. In: Pretreatment of Lignocellulosic Biomass for Bioenergy Production, pp. 45-60.'),
    p('Li C, Zhao D and Sun E (2019). Isofraxidin and atherosclerosis. Phytomedicine, 59(1): 10-15.'),
    p('Wang F (2020). Modeling and Simulation of Sono-Processes.')
  ] }] });
  const z = await JSZip.loadAsync(await Packer.toBuffer(doc));
  const chart = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><c:chart><c:plotArea><c:barChart><c:barDir val="col"/><c:ser><c:idx val="0"/><c:tx><c:strRef><c:strCache><c:pt idx="0"><c:v>Extraction rate</c:v></c:pt></c:strCache></c:strRef></c:tx>
    <c:errBars><c:errDir val="y"/><c:errBarType val="both"/><c:errValType val="cust"/><c:plus><c:numRef><c:numCache><c:pt idx="0"><c:v>0.12</c:v></c:pt><c:pt idx="1"><c:v>0.09</c:v></c:pt><c:pt idx="2"><c:v>0.05</c:v></c:pt></c:numCache></c:numRef></c:plus></c:errBars>
    <c:cat><c:strRef><c:strCache><c:pt idx="0"><c:v>Ethanol</c:v></c:pt><c:pt idx="1"><c:v>Methanol</c:v></c:pt><c:pt idx="2"><c:v>Water</c:v></c:pt></c:strCache></c:strRef></c:cat>
    <c:val><c:numRef><c:numCache><c:pt idx="0"><c:v>4.5213</c:v></c:pt><c:pt idx="1"><c:v>3.1</c:v></c:pt><c:pt idx="2"><c:v>1.95</c:v></c:pt></c:numCache></c:numRef></c:val></c:ser></c:barChart>
    <c:catAx><c:axPos val="b"/><c:title><c:tx><c:rich><a:p><a:r><a:t>Solvent</a:t></a:r></a:p></c:rich></c:tx></c:title></c:catAx><c:valAx><c:axPos val="l"/><c:title><c:tx><c:rich><a:p><a:r><a:t>Extraction rate (%)</a:t></a:r></a:p></c:rich></c:tx></c:title></c:valAx></c:plotArea></c:chart></c:chartSpace>`;
  z.file('word/charts/chart1.xml', chart);
  let rels = await z.file('word/_rels/document.xml.rels').async('string');
  z.file('word/_rels/document.xml.rels', rels.replace('</Relationships>', '<Relationship Id="rIdChart1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/chart" Target="charts/chart1.xml"/></Relationships>'));
  let ct = await z.file('[Content_Types].xml').async('string');
  z.file('[Content_Types].xml', ct.replace('</Types>', '<Override PartName="/word/charts/chart1.xml" ContentType="application/vnd.openxmlformats-officedocument.drawingml.chart+xml"/></Types>'));
  const drawing = '<w:r><w:drawing><wp:inline xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"><wp:extent cx="4572000" cy="2743200"/><a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart"><c:chart xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" r:id="rIdChart1"/></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>';
  const xml = await z.file('word/document.xml').async('string');
  z.file('word/document.xml', xml.replace(/<w:r>(?:(?!<w:r>)[\s\S])*?\[\[CHART\]\][\s\S]*?<\/w:r>/, drawing));
  return z.generateAsync({ type: 'nodebuffer' });
}

(async () => {
  const app = require('../server');
  const port = await app.start({ port: 0 });
  const base = `http://127.0.0.1:${port}`;
  let cookie = '';
  const call = async (method, path, body, form) => {
    const r = await fetch(base + path, { method, headers: { ...(form ? {} : { 'Content-Type': 'application/json' }), ...(cookie ? { Cookie: cookie } : {}) }, body: form || (body ? JSON.stringify(body) : undefined) });
    const c = r.headers.get('set-cookie');
    if (c) cookie = c.split(';')[0];
    return r;
  };
  assert.ok((await (await call('POST', '/api/auth/login', { email: 'admin@test.local', password: 'admin-pass-123' })).json()).success, 'login');

  const fd = new FormData();
  fd.append('file', new Blob([await manuscript()]), 'GP-16999 manuscript.docx');
  fd.append('ai', '12'); fd.append('si', '21'); fd.append('single', '4');
  fd.append('paperList', 'Ayesha Khan; Bilal Ahmad');
  fd.append('checklist', new Blob([await arriveChecklist()]), 'ARRIVE checklist.docx');
  const t0 = Date.now();
  const res = await (await call('POST', '/api/galley', null, fd)).json();
  assert.ok(res.success, `checklist made: ${res.message}`);
  const s = res.sheet, A = k => s.items[k];
  ok(`75 points answered in ${Date.now() - t0} ms: ${JSON.stringify(s.summary)}, MS No ${s.msNo}`);
  assert.strictEqual(s.msNo, '16999', 'MS No from the file name');
  assert.match(String(s.version), /^\d+$/, 'Version Number filled (file name, else the checklists of this MS No so far + 1)');
  assert.strictEqual(Object.keys(s.items).length, 75, 'all 75 points');

  const expect = {
    email: 'yes', 'abs-headings': 'yes', 'abs-words': 'yes', 'abs-numbers': 'yes', 'p-values': 'no', keywords: 'no', 'intro-gap': 'yes',
    chemicals: 'no', 'stat-software': 'no', brackets: 'no', 'fig-order': 'no', 'fig-scale': 'yes', 'table-order': 'yes', 'table-captions': 'yes', 'table-footnotes': 'yes',
    decimals: 'no', limitations: 'yes', declarations: 'no', screening: 'no', 'paper-list': 'no', pronouns: 'no', 'et-al': 'no', 'results-tables': 'yes',
    // the Dec 2026 form's new points (rules only: no AI in the tests)
    liter: 'no', italics: 'no', 'kw-present': 'no', 'abs-design': 'yes', 'abs-background': 'yes', 'ref-recency': 'no', criteria: 'no', 'methods-abstract': 'no', 'trial-reg': 'na',
    'int-m3': 'yes', 'ref-letters': 'na', 'book-format': 'na', 'reporting-checklist': 'yes', 'chk-na': 'no', 'chk-subitems': 'no', 'chk-ethics': 'no', 'fig-trends': 'yes', 'abs-text': 'yes'
  };
  for (const [k, v] of Object.entries(expect)) assert.strictEqual(A(k).value, v, `${k}: expected ${v}, got ${A(k).value} – ${A(k).evidence} ${JSON.stringify(A(k).details)}`);
  assert.ok(A('p-values').details.some(d => /Capital P/.test(d)), 'the capital P is named');
  assert.ok(A('et-al').details.some(d => /Jones/.test(d)) && !A('et-al').details.some(d => /Smith/.test(d)), 'the plain "et al." is named, the italic one is not');
  assert.ok(A('brackets').details.some(d => /Table 1\) \(P/.test(d)), 'the side-by-side brackets are quoted');
  assert.ok(A('fig-order').details.some(d => /Fig\. 2 is first cited before Fig\. 1/.test(d)), 'Fig. 2 before Fig. 1');
  assert.ok(A('declarations').evidence.includes('Conflict of interest') && !A('declarations').evidence.includes('Funding'), 'only the conflict of interest is missing');
  assert.ok(A('keywords').details.some(d => /alphabetical/.test(d)) && A('keywords').details.some(d => /antioxidant/.test(d)), 'keywords: order and capital');
  assert.ok(A('chemicals').details.some(d => /without country.*Sigma/.test(d)), 'Sigma-Aldrich without its country');
  assert.ok(A('stat-software').details.some(d => /version/.test(d)), 'SPSS without its version');
  assert.ok(A('decimals').details.some(d => /ALT/.test(d)), 'ALT values with 2 and 1 decimals');
  assert.ok(A('screening').details.some(d => /21%/.test(d)) && !A('screening').details.some(d => /AI 12%/.test(d)), 'similarity above 19%, AI within 30%');
  assert.ok(A('paper-list').details.some(d => /Bilal Ahmed/.test(d)), 'Ahmed against Ahmad');
  assert.ok(A('pronouns').details.some(d => /We observed/.test(d)), 'the pronoun is quoted');
  assert.ok(A('liter').details.some(d => /10 ml of saline/.test(d)), 'the lowercase ml is quoted');
  assert.ok(/Nigella sativa/.test(A('italics').evidence) && A('italics').details.some(d => /Not italic/.test(d)), `the species name italic in one place only: ${A('italics').evidence}`);
  assert.ok(A('kw-present').details.some(d => /antioxidant/.test(d)), 'the keyword never used');
  assert.ok(A('chk-na').details.some(d => /Not reported/.test(d)) && A('chk-na').details.some(d => /NA without a reason/.test(d)), `checklist: “Not reported” and a bare NA: ${JSON.stringify(A('chk-na').details)}`);
  assert.ok(A('chk-subitems').details.some(d => /together/.test(d)), `checklist: sub-items answered together: ${JSON.stringify(A('chk-subitems').details)}`);
  // the Report: every No, in the manuscript's order, each with its location and corrective action
  assert.strictEqual(s.report.length, s.summary.no, 'one Report row per No');
  assert.ok(s.report.every(r => r.parameter && r.finding && r.location && r.action), 'each row complete');
  const order = s.report.map(r => r.key);
  assert.ok(order.indexOf('keywords') < order.indexOf('chemicals') && order.indexOf('chemicals') < order.indexOf('brackets') && order.indexOf('brackets') < order.indexOf('journal-abbrev'), `Report in the manuscript's order: ${order.join(', ')}`);
  assert.ok(/Results/.test(A('brackets').where) && /p\. ~?\d/.test(A('brackets').where), `location with heading and page: ${A('brackets').where}`);
  assert.ok(/Abstract/.test(A('methods-abstract').where) && /Materials and Methods/.test(A('methods-abstract').where), `a cross-section point names both places: ${A('methods-abstract').where}`);
  assert.ok(['yes', 'na'].includes(A('results-figures').value), `figure values answered: ${A('results-figures').evidence}`);
  assert.strictEqual(A('novelty').value, 'no', 'novelty: no literature search and no statement of what is new');
  assert.strictEqual(A('concl-novel').value, 'no', 'novel conclusion: not stated, not searched');
  assert.ok(A('novelty').details.some(d => /does not state what is new/.test(d)), 'no novelty statement in the manuscript');
  assert.ok(s.tables.length === 1 && /^Table 1/.test(s.tables[0].caption) && s.tables[0].size[0] === 3, 'the table is kept for the editor to review');
  assert.strictEqual(s.outcome, 'corrections');
  ok('planted faults answered No with their places; the correct parts Yes; figure values answered');

  // the ways of writing that were misread
  {
    const wf = new FormData();
    wf.append('file', new Blob([await wellWritten()]), 'GP-17001 manuscript.docx');
    const w = await (await call('POST', '/api/galley', null, wf)).json();
    assert.ok(w.success, `second checklist: ${w.message}`);
    const B = k => w.sheet.items[k];
    const right = {
      'title-complete': 'yes', email: 'yes', abbreviations: 'yes', 'intro-gap': 'yes', chemicals: 'yes', criteria: 'na', 'stat-software': 'yes',
      'table-order': 'yes', 'fig-order': 'yes', 'fig-captions': 'yes', 'table-footnotes': 'yes', limitations: 'yes', declarations: 'yes', 'results-tables': 'yes', duplicates: 'yes'
    };
    for (const [k, v] of Object.entries(right)) assert.strictEqual(B(k).value, v, `${k}: expected ${v}, got ${B(k).value} – ${B(k).evidence} ${JSON.stringify(B(k).details)}`);
    assert.ok(/sana\.khan@uok\.edu\.pk/.test(B('email').evidence), 'the address after the Introduction’s first paragraph');
    assert.ok(/2 author/.test(B('title-complete').evidence) && !/Raza/.test(w.sheet.title), 'authors with letter marks are authors, not the title');
    assert.ok(/Future studies/.test(B('limitations').details.join(' ')), 'the future direction quoted');
    ok('a correct manuscript written in the ways misread before is answered Yes / NA throughout');
  }

  // the editor's change
  const put =await (await call('PUT', `/api/galley/${res.id}`, { items: { 'fig-trends': 'no', declarations: 'yes' }, notes: { declarations: 'COI added in proof' } })).json();
  assert.strictEqual(put.sheet.items['fig-trends'].value, 'no');
  assert.strictEqual(put.sheet.items.declarations.note, 'COI added in proof');
  assert.deepStrictEqual([put.sheet.summary.yes, put.sheet.summary.no], [s.summary.yes, s.summary.no], 'one Yes and one No swapped by the editor');
  ok('editor’s answers and notes saved');

  const list = await (await call('GET', '/api/galleys')).json();
  assert.ok(list.checklists.some(c => c.id === res.id), 'listed');
  const one = await (await call('GET', `/api/galley/${res.id}`)).json();
  assert.strictEqual(one.sections.length, 17, '17 sections of the form (Dec 2026 edition)');
  assert.ok(one.sections[1].items[0].parameter && one.sections[1].items[0].fix, 'each point with its parameter and corrective action');

  // the journal's Word form with the answers ticked and the findings after the table
  const r = await call('GET', `/api/galley/${res.id}/docx`);
  assert.strictEqual(r.status, 200);
  const z = await JSZip.loadAsync(Buffer.from(await r.arrayBuffer()));
  const xml = await z.file('word/document.xml').async('string');
  const ticks = (xml.match(/✓/g) || []).length;
  const answered = Object.values(put.sheet.items).filter(a => a.value).length;
  assert.strictEqual(ticks, answered, `one tick per answered point (${ticks} of ${answered})`);
  assert.ok(/Findings/.test(xml) && /COI added in proof/.test(xml) && />16999</.test(xml), 'findings, the editor’s note and the MS No in the form');
  assert.ok(/>Report</.test(xml) && /Corrective Action/.test(xml) && /Location \(Heading &amp; page No\.\)/.test(xml), 'the Report table after the checklist');
  assert.ok(/Write the litre symbol as a capital L/.test(xml), 'a corrective action in the Report');
  assert.ok(!/DD-MM-YYYY/.test(xml), 'the date filled in');
  assert.ok(/>Novelty</.test(xml) && /numbered, descriptive title/.test(xml) && /Tables read from the manuscript/.test(xml), 'the Novelty section, the table-title row and the tables read are in the form');
  ok(`Word form: ${ticks} answers ticked, findings and notes after the table`);

  // an editor's checklist is shown to the Super Admin (with who checked it); editors see only their own
  const mk = await (await call('POST', '/api/admin/users', { email: 'galley-ed@test.local', name: 'Galley Editor', role: 'editor', password: 'galley-pass-123', allowWeb: true })).json();
  assert.ok(mk.success, 'editor created');
  const adminCookie = cookie;
  cookie = '';
  assert.ok((await (await call('POST', '/api/auth/login', { email: 'galley-ed@test.local', password: 'galley-pass-123' })).json()).success, 'editor login');
  const efd = new FormData();
  efd.append('file', new Blob([await manuscript()]), 'GP-17000 manuscript.docx');
  const er = await (await call('POST', '/api/galley', null, efd)).json();
  assert.ok(er.success, 'editor checklist');
  const elist = await (await call('GET', '/api/galleys')).json();
  assert.ok(!elist.allUsers && elist.checklists.every(c => c.id !== res.id), 'the editor does not see the Super Admin’s checklist');
  assert.strictEqual((await call('GET', `/api/galley/${res.id}`)).status, 404, 'nor open it');
  cookie = adminCookie;
  const alist = await (await call('GET', '/api/galleys')).json();
  const theirs = alist.checklists.find(c => c.id === er.id);
  assert.ok(alist.allUsers && theirs && theirs.userName === 'Galley Editor' && !theirs.mine, 'the Super Admin sees the editor’s checklist and who checked it');
  assert.ok(alist.checklists.find(c => c.id === res.id)?.mine, 'and their own');
  assert.strictEqual((await call('GET', `/api/galley/${er.id}`)).status, 200, 'and opens it');
  assert.strictEqual((await call('GET', `/api/galley/${er.id}/docx`)).status, 200, 'and downloads its Word form');
  ok('every user’s checklists are shown to the Super Admin; editors see only their own');

  // written as G.P-15809: styled italics, pictures with their captions, a short table title, the study's own genes
  {
    const sf = new FormData();
    sf.append('file', new Blob([await styledManuscript()]), 'G.P-15809 manuscript.docx');
    const st = await (await call('POST', '/api/galley', null, sf)).json();
    assert.ok(st.success, `styled checklist: ${st.message}`);
    const C = k => st.sheet.items[k];
    assert.strictEqual(C('et-al').value, 'yes', `et al italic through its style, the full stop upright: ${C('et-al').evidence} ${JSON.stringify(C('et-al').details)}`);
    assert.ok(/All 2 /.test(C('et-al').evidence), `both styled “et al.” counted italic: ${C('et-al').evidence}`);
    assert.strictEqual(C('table-captions').value, 'yes', `“Primer design.” is a title: ${JSON.stringify(C('table-captions').details)}`);
    assert.ok(!C('table-footnotes').details.some(d => /SLP-2|CCBE1|PTC/.test(d)), `the study’s own genes are not asked of each footnote: ${JSON.stringify(C('table-footnotes').details)}`);
    assert.ok(!C('fig-captions').details.some(d => /SLP-2|CCBE1|PTC/.test(d)), `nor of each figure caption: ${JSON.stringify(C('fig-captions').details)}`);
    const figs = st.sheet.figures;
    assert.deepStrictEqual(figs.map(f => [f.n, f.pics.length]), [[1, 1], [2, 2]], `pictures matched to their captions: ${JSON.stringify(figs.map(f => [f.n, f.pics.length]))}`);
    assert.ok(figs.every(f => f.pics.every(x => x.width === 1200 && x.dpi === 240 && x.thumbData && !x.thumbKey && !x.thumb)), `size, dpi and the thumbnail kept (inline, not on R2): ${JSON.stringify(figs)}`);
    const img = await call('GET', `/api/galley/${st.id}/figure/0`);
    assert.strictEqual(img.status, 200);
    assert.strictEqual(img.headers.get('content-type'), 'image/jpeg', 'the thumbnail is served');
    assert.strictEqual(st.sheet.tables[0].rows.length, 3, 'every table row kept');
    await call('DELETE', `/api/galley/${st.id}`);
    ok('styled italics, pictures at their captions with thumbnails, short table titles and the study’s own genes');
  }

  // written as the isofraxidin G.P: a Word chart's values and axis title, table values after "Table 1 shows", books
  {
    const cf = new FormData();
    cf.append('file', new Blob([await chartManuscript()]), 'isofraxidin.docx');
    const ch = await (await call('POST', '/api/galley', null, cf)).json();
    assert.ok(ch.success, `chart checklist: ${ch.message}`);
    const C = k => ch.sheet.items[k];
    const f1 = ch.sheet.figures.find(f => f.n === 1);
    assert.ok(f1 && f1.pics.length === 1 && f1.pics[0].format === 'Word chart' && f1.pics[0].thumbData, `the Word chart is Fig. 1's picture, drawn: ${JSON.stringify(ch.sheet.figures.map(f => [f.n, f.pics.map(x => x.name)]))}`);
    assert.deepStrictEqual(f1.pics[0].chart.series[0].vals, ['4.5213', '3.1', '1.95'], 'the chart’s values are read');
    assert.strictEqual(f1.pics[0].chart.yTitle, 'Extraction rate (%)', 'its Y-axis title');
    assert.strictEqual(C('results-figures').value, 'no', `2.95% is not the chart’s 1.95: ${C('results-figures').evidence}`);
    // the one value to correct, then the values that were found (so the answer shows what it rests on)
    assert.ok(C('results-figures').details.filter(d => /not among/.test(d)).length === 1 && /2\.95%/.test(C('results-figures').details[0]) && C('results-figures').details.some(d => /4\.52%.*found in the chart/.test(d)) && /2 of 3|1 of 3/.test(C('results-figures').evidence), `only 2.95% named: ${JSON.stringify(C('results-figures'))}`);
    assert.strictEqual(C('fig-axes').value, 'yes', `the Y-axis title matches the legend: ${JSON.stringify(C('fig-axes'))}`);
    assert.strictEqual(C('results-tables').value, 'yes', `the values after “Table 1 shows” are compared: ${C('results-tables').evidence}`);
    assert.ok(/All 2 /.test(C('results-tables').evidence), C('results-tables').evidence);
    assert.ok(!C('journal-abbrev').details.some(d => /Pretreatment|Sono-Processes/.test(d)), `book titles are not journal names: ${JSON.stringify(C('journal-abbrev').details)}`);
    assert.strictEqual(C('book-format').value, 'no', `the chapter without editors, edition, publisher and city: ${JSON.stringify(C('book-format'))}`);
    assert.ok(C('book-format').details.some(d => /\[1\] Chapter without editors/.test(d)), JSON.stringify(C('book-format').details));
    await call('DELETE', `/api/galley/${ch.id}`);
    ok('Word chart read as Fig. 1 (values, axis title), table values after their citation, book titles not abbreviated');
  }

  await call('DELETE', `/api/galley/${er.id}`);
  await call('DELETE', `/api/galley/${res.id}`);
  console.log('galley proof checklist test passed');
  process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });
