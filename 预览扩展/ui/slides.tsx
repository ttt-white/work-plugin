import { PptxViewer } from '@silurus/ooxml/pptx';
import { legacyPpt } from '@silurus/ooxml-legacy-office/ppt';
import { office } from './lib/office';

office('slides', ({ canvas, change, options }) => {
  const viewer = new PptxViewer(canvas!, {
    ...options, legacyPpt, enableTextSelection: true, enableMediaPlayback: false,
    hiddenSlideMode: 'show', onSlideChange: change,
  });
  return {
    viewer, open: data => viewer.load(data), jump: index => viewer.goToSlide(index),
    initial: () => change(viewer.slideIndex, viewer.slideCount, viewer.layoutComplete),
  };
});
