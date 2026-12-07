import type {
  ChatMessageCitation,
  PlatformChatCitationSource,
} from '@gleanwork/api-client/models/components'
import type { Source } from '../../shared/types.ts'

/** A source from a citation annotation on the agents API. */
export function sourceFromAnnotation(source: PlatformChatCitationSource): Source {
  switch (source.type) {
    case 'DOCUMENT':
      return {
        kind: 'document',
        title: source.title ?? source.url ?? source.document_id ?? 'Untitled document',
        url: source.url,
        datasource: source.datasource,
      }
    case 'PERSON':
      return { kind: 'person', title: source.name ?? 'Person', url: source.url }
    case 'FILE':
      return {
        kind: 'file',
        title: source.title ?? 'File',
        url: source.url,
        datasource: source.datasource,
      }
    case 'CUSTOM_ENTITY':
      return {
        kind: 'other',
        title: source.title ?? source.name ?? 'Entity',
        url: source.url,
        datasource: source.datasource,
      }
    default: {
      const unknown: never = source
      throw new Error(`Unknown citation source: ${JSON.stringify(unknown)}`)
    }
  }
}

/** A source from a citation on the chat API. Null when the citation names nothing that can be shown. */
export function sourceFromChatCitation(citation: ChatMessageCitation): Source | null {
  const { sourceDocument, sourceFile, sourcePerson, sourceCustomEntity, sourceSkill } = citation
  if (sourceDocument) {
    return {
      kind: 'document',
      title: sourceDocument.title ?? sourceDocument.url ?? 'Untitled document',
      url: sourceDocument.url,
      datasource: sourceDocument.datasource,
    }
  }
  if (sourceFile) {
    return { kind: 'file', title: sourceFile.name ?? 'Uploaded file', url: sourceFile.url }
  }
  if (sourcePerson) return { kind: 'person', title: sourcePerson.name }
  if (sourceCustomEntity?.title) {
    return { kind: 'other', title: sourceCustomEntity.title, datasource: sourceCustomEntity.datasource }
  }
  if (sourceSkill?.name) return { kind: 'other', title: sourceSkill.name, url: sourceSkill.url }
  return null
}
