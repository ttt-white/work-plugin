import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
export function ChatMarkdown({content}: {content:string; workspacePath?: string; streaming?: boolean}) {
  return <div className="native-chat-markdown min-w-0 max-w-full text-sm leading-relaxed wrap-anywhere"><Markdown remarkPlugins={[remarkGfm]}>{content}</Markdown></div>;
}
