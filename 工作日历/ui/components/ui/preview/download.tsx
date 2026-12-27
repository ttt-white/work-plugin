import type { Ref } from 'react';
import { Button } from '../button';

/** A non-visual download target for client-generated files. */
export function DownloadLink({ ref }: { ref: Ref<HTMLAnchorElement> }) {
  return (
    <Button asChild variant="link" className="hidden">
      <a ref={ref} download aria-hidden tabIndex={-1}>
        下载文件
      </a>
    </Button>
  );
}
