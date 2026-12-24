/**
 * 房间里的活动约定。
 *
 * 巧儿只认这份约定，不认某一种活动：
 *   create(ctx)          接受邀请时，生成一局的状态
 *   advance(state, ctx)  时间往前走：返回 { changed?, finished? }
 *   act(state, ctx)      某个参与者做了一个动作：返回 { changed?, finished? }
 *   view(state, ctx)     给这个参与者看的快照，不能带别人的 sid
 *   result(state, ctx)   结束后放进聊天里的一张结果卡
 *
 * ctx 里只有时间、两个参与者的顺序下标（0 / 1）和当下是谁，没有 HTTP、没有磁盘。
 * 活动可以自己抛 ActivityError，巧儿会把它翻成人话回给前端。
 */

export class ActivityError extends Error {
  constructor(code, message, status = 409) {
    super(message)
    this.name = 'ActivityError'
    this.code = code
    this.status = status
  }
}

const REQUIRED_METHODS = ['create', 'advance', 'act', 'view', 'result']

export function createActivityRegistry(definitions = []) {
  const byId = new Map()

  for (const definition of definitions) {
    if (!definition || typeof definition.id !== 'string' || !/^[a-z][a-z0-9-]{1,31}$/.test(definition.id)) {
      throw new Error('活动需要一个小写英文 id')
    }
    if (byId.has(definition.id)) throw new Error(`活动 id 重复：${definition.id}`)
    if (typeof definition.name !== 'string' || !definition.name.trim()) {
      throw new Error(`活动 ${definition.id} 没有一个名字`)
    }
    for (const method of REQUIRED_METHODS) {
      if (typeof definition[method] !== 'function') {
        throw new Error(`活动 ${definition.id} 缺少 ${method}()`)
      }
    }
    byId.set(definition.id, definition)
  }

  return {
    get(id) {
      return byId.get(id) || null
    },

    /** 给界面看的目录。这里只放公开信息，别把内部函数或状态带上。 */
    list() {
      return [...byId.values()].map(definition => ({
        id: definition.id,
        name: definition.name,
        mark: definition.mark || '',
        blurb: definition.blurb || '',
        detail: definition.detail || '',
        durationHint: definition.durationHint || '',
      }))
    },
  }
}
