# Traduttore di regolamenti
Traduce regolamenti PDF dall'inglese all'italiano mantenendo l'impaginazione.

- `motore.js`: legge testi, posizioni e caratteri del PDF, li toglie dalla pagina e reimpagina l'italiano
- `app.js`: schermate, traduzione, salvataggio nel browser, esportazione in PDF
- `rete.js`: Gemini tramite Firebase AI Logic (progetto `tavolo-del-master`), lettura delle scansioni, download
- `lib/`, `ocr/`: pdf.js, pdf-lib, Firebase, Tesseract

I PDF restano sul dispositivo: a Google vanno solo i testi da tradurre.
