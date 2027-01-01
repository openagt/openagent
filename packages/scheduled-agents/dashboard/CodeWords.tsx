import { Fragment } from 'react'
import { splitAtAddresses } from '@openagt/ui/module'

/** A sentence of the `scheduler` command, its `backticked` words set as code and a web address made a link: what a person types is shown as such, and where it sends them opens. */
export function CodeWords({ text }: { text: string }) {
  return text.split('`').map((part, index) =>
    index % 2 === 1 ? (
      <code key={index} className="rounded-sm bg-muted px-1 font-mono">
        {part}
      </code>
    ) : (
      <Fragment key={index}>
        {splitAtAddresses(part).map((words, at) =>
          at % 2 === 1 ? (
            <a key={at} href={words} target="_blank" rel="noreferrer" className="underline underline-offset-2">
              {words}
            </a>
          ) : (
            words
          ),
        )}
      </Fragment>
    ),
  )
}
