import { Fragment, type ReactNode } from 'react'

// A deliberately small markdown renderer: headings, bold, inline code, links,
// bullets, numbered lists and quotes. Enough for an agent answer, and no new
// dependency for the one place it is used.

function inline(text: string, keyPrefix: string): ReactNode[] {
  const nodes: ReactNode[] = []
  const pattern = /(\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\([^)]+\))/g
  let last = 0
  let match: RegExpExecArray | null
  let index = 0

  while ((match = pattern.exec(text)) !== null) {
    if (match.index > last) nodes.push(text.slice(last, match.index))
    const token = match[0]
    const key = `${keyPrefix}-${index++}`

    if (token.startsWith('**')) {
      nodes.push(
        <strong key={key} className="font-semibold">
          {token.slice(2, -2)}
        </strong>,
      )
    } else if (token.startsWith('`')) {
      nodes.push(
        <code key={key} className="rounded bg-muted px-1.5 py-0.5 font-mono text-[0.85em]">
          {token.slice(1, -1)}
        </code>,
      )
    } else {
      const label = token.slice(1, token.indexOf(']'))
      const href = token.slice(token.indexOf('](') + 2, -1)
      const internal = href.startsWith('/')
      nodes.push(
        <a
          key={key}
          href={href}
          {...(internal ? {} : { target: '_blank', rel: 'noreferrer noopener' })}
          className="underline decoration-muted-foreground/40 underline-offset-2 hover:text-brand-red"
        >
          {label}
        </a>,
      )
    }
    last = match.index + token.length
  }

  if (last < text.length) nodes.push(text.slice(last))
  return nodes
}

export function AnswerMarkdown({ markdown }: { markdown: string }) {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n')
  const blocks: ReactNode[] = []
  let list: { ordered: boolean; items: string[] } | null = null

  const flushList = (key: string) => {
    if (!list) return
    const { ordered, items } = list
    const ListTag = ordered ? 'ol' : 'ul'
    blocks.push(
      <ListTag
        key={key}
        className={`my-2 space-y-1 ${ordered ? 'list-decimal' : 'list-disc'} pl-5 marker:text-muted-foreground`}
      >
        {items.map((item, index) => (
          <li key={index}>{inline(item, `${key}-${index}`)}</li>
        ))}
      </ListTag>,
    )
    list = null
  }

  lines.forEach((raw, index) => {
    const line = raw.trimEnd()
    const key = `block-${index}`

    const bullet = line.match(/^\s*[-*]\s+(.*)$/)
    const numbered = line.match(/^\s*\d+[.)]\s+(.*)$/)

    if (bullet) {
      if (list && list.ordered) flushList(`${key}-flush`)
      list = list && !list.ordered ? { ...list, items: [...list.items, bullet[1]] } : { ordered: false, items: [bullet[1]] }
      return
    }
    if (numbered) {
      if (list && !list.ordered) flushList(`${key}-flush`)
      list = list && list.ordered ? { ...list, items: [...list.items, numbered[1]] } : { ordered: true, items: [numbered[1]] }
      return
    }

    flushList(`${key}-flush`)

    if (!line.trim()) return

    const heading = line.match(/^(#{1,4})\s+(.*)$/)
    if (heading) {
      const level = heading[1].length
      const size = level <= 2 ? 'text-[17px]' : 'text-[15px]'
      blocks.push(
        <p key={key} className={`mt-4 mb-1 font-semibold ${size}`}>
          {inline(heading[2], key)}
        </p>,
      )
      return
    }

    if (line.startsWith('> ')) {
      blocks.push(
        <blockquote key={key} className="my-2 border-l-2 border-brand-red/40 pl-3 text-muted-foreground">
          {inline(line.slice(2), key)}
        </blockquote>,
      )
      return
    }

    blocks.push(
      <p key={key} className="my-2 leading-[1.65]">
        {inline(line, key)}
      </p>,
    )
  })

  flushList('block-final')

  return <Fragment>{blocks}</Fragment>
}
