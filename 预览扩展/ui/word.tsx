import { DocxScrollViewer } from '@silurus/ooxml/docx';
import { legacyDoc } from '@silurus/ooxml-legacy-office/doc';
import { office } from './lib/office';

office('word', ({ surface, change, options }) => {
  const viewer = new DocxScrollViewer(surface, {
    ...options, legacyDoc, progressiveLayout: true, sliceLayout: true, refitOnResize: true,
    enableTextSelection: true, onVisiblePageChange: change,
    gap: 14, paddingTop: 16, paddingBottom: 16, paddingLeft: 16, paddingRight: 16,
    background: 'transparent', overscan: 1,
  });
  return {
    viewer, open: data => viewer.load(data), jump: index => viewer.scrollToPage(index),
    initial: () => change(viewer.topVisiblePage, viewer.pageCount, viewer.layoutComplete),
  };
});
