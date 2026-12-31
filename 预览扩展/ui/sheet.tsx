import { XlsxSheetViewer } from '@silurus/ooxml/xlsx';
import { legacyXls } from '@silurus/ooxml-legacy-office/xls';
import { office } from './lib/office';

office('sheet', ({ canvas, change, options, ext }) => {
  const viewer = new XlsxSheetViewer(canvas!, {
    ...options, legacyXls, onSheetChange: change, resizable: true, showScrollbars: true,
    hiddenSheetMode: 'show', xlsxWorksheetLimits: { maxCells: 1_000_000 },
  });
  return {
    viewer, open: data => viewer.load(data, ext === 'csv' || ext === 'tsv' ? { format: ext } : undefined),
    jump: index => viewer.goToSheet(index), names: () => viewer.sheetNames,
    initial: () => change(viewer.sheetIndex, viewer.sheetCount),
  };
});
