import { CREATION_STORY } from '../data/creationStory'

type Speaker = 'fable5' | 'ai' | 'chuxia'

const SPEAKER_NAME: Record<Speaker, string> = {
  fable5: 'Fable5',
  ai: 'GPT5.6',
  chuxia: '初夏阳光',
}

function Avatar({ speaker }: { speaker: Speaker }) {
  return (
    <span className={`story-avatar avatar-${speaker}`} aria-hidden>
      {speaker === 'ai' ? (
        <><span className="ai-core" /><span className="ai-orbit one" /><span className="ai-orbit two" /></>
      ) : speaker === 'fable5' ? (
        <><span className="cf-mark one" /><span className="cf-mark two" /><span className="cf-core" /></>
      ) : (
        <><span className="cx-sky" /><span className="cx-hill" /><span className="cx-wind one" /><span className="cx-wind two" /></>
      )}
    </span>
  )
}

export function CreationStoryPage() {
  return (
    <div className="story-page">
      <header className="story-head">
        <span className="story-kicker">Hidden Conversation</span>
        <h1>这个网站是怎样长出来的</h1>
        <p>从 Fable5 打下地基，到 GPT5.6 接棒迭代，初夏阳光一直把每个细节磨到顺手。</p>
        <div className="story-people" aria-label="Fable5（AI） + GPT5.6（AI） × 初夏阳光（Creator）">
          <span><Avatar speaker="fable5" /><b>Fable5</b><small>（AI）</small></span>
          <i>+</i>
          <span><Avatar speaker="ai" /><b>GPT5.6</b><small>（AI）</small></span>
          <i>×</i>
          <span><Avatar speaker="chuxia" /><b>初夏阳光</b><small>（Creator）</small></span>
        </div>
      </header>

      <main className="story-thread">
        {CREATION_STORY.map((chapter) => (
          <section className="story-chapter" key={chapter.title}>
            <div className="story-divider">
              <span>{chapter.date}</span>
              <strong>{chapter.title}</strong>
            </div>
            {chapter.messages.map((message, index) => (
              <article className={`story-message from-${message.speaker}`} key={`${chapter.title}-${index}`}>
                <Avatar speaker={message.speaker} />
                <div className="story-message-body">
                  <span className="story-name">
                    {SPEAKER_NAME[message.speaker]}
                  </span>
                  <p>{message.text}</p>
                </div>
              </article>
            ))}
          </section>
        ))}
      </main>

      <footer className="story-footer">
        <span className="story-cursor" aria-hidden />
        故事还没有结束。后续重要对话会继续追加到这里。
      </footer>
    </div>
  )
}
