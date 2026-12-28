import type { ReactNode } from 'react'
import type { UiQuestionProps } from '../module/index.js'
import { renderFor, useMountedModules } from '../lib/use-modules.js'
import { InlineMarkdown } from './Markdown.js'
import { ModuleSlot } from './ModulePageView.js'

/**
 * A question a run stopped on, in the chat: drawn by the module that asks (`ui.render`, kind
 * `question`, ask's card), in its slot, where it is on in the run's project. Where none is, the
 * question in words, what it asks and what it offers: the person replies with a message. `otherwise`:
 * what stands there instead of those words; `around`: what the module's card is drawn in.
 */
export function AskedQuestion({ otherwise, around = card => card, ...props }: UiQuestionProps & { otherwise?: ReactNode; around?: (card: ReactNode) => ReactNode }) {
  const render = renderFor(useMountedModules(), 'question', props.projectId)
  if (!render) return otherwise ?? <QuestionInWords question={props.question} />
  const { Render } = render
  return around(
    <ModuleSlot package={render.package} label="question">
      <Render {...props} />
    </ModuleSlot>,
  )
}

/** A question as words, and each asked with it under it: its title, then each option, with its detail. Nothing to pick. */
function QuestionInWords({ question }: Pick<UiQuestionProps, 'question'>) {
  return (
    <section aria-label={question.title} className="flex w-full max-w-140 flex-col gap-4 font-sans text-sm wrap-anywhere">
      {[question, ...(question.next ?? [])].map((asked, at) => (
        <div key={at} className="flex flex-col gap-2">
          <p className="whitespace-pre-line">
            <InlineMarkdown text={asked.title} />
          </p>
          <ul className="flex list-disc flex-col gap-1 pl-5 text-muted-foreground">
            {asked.options.map(option => (
              <li key={option.id}>
                <span className="text-foreground">
                  <InlineMarkdown text={option.label} />
                </span>
                {option.detail && (
                  <>
                    {' — '}
                    <InlineMarkdown text={option.detail} />
                  </>
                )}
              </li>
            ))}
          </ul>
        </div>
      ))}
    </section>
  )
}
