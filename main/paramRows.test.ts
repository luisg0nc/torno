import { describe, expect, it } from 'vitest'
import type { ParamField } from './kernel'
import { paramRow } from './paramRows'

const field = (over: Partial<ParamField>): ParamField => ({
  name: 'wall', type: 'float', default: 2, value: 2, literal: true, editable: 'float', choices: null, metadata: {}, unit: null, doc: null, ...over
})
const row = (over: Partial<ParamField>) => paramRow(field(over), undefined, null)

describe('the row of a field', () => {
  it('says which count of the panel a size is in, and puts no other kind of field in one', () => {
    const counted = (over: Partial<ParamField>) => row(over).counted
    expect([counted({ doc: 'assumed: a guess' }), counted({ doc: 'Brief: asked for' }), counted({ doc: 'how thick' }), counted({}), counted({ doc: 'person: said' })]).toEqual(['assumed', 'brief', 'none', 'none', null])
    expect([counted({ type: 'str', editable: null, default: 'tray', doc: 'brief: a name' }), counted({ type: 'bool', editable: 'bool', default: true })]).toEqual([null, null])
  })

  it('says a value that is worked out in the model, and nothing where there is none to say', () => {
    expect(row({})).toMatchObject({ worked: false, text: '2' })
    expect(row({ literal: false, editable: null, default: 21.25 })).toMatchObject({ worked: true, text: '21.25', unit: 'mm' })
    // A nested dataclass: the engine has no value of it that JSON can say.
    expect(row({ type: 'Pedal', literal: false, editable: null, default: null })).toMatchObject({ worked: true, text: '' })
    // A `None` the model writes out is its value.
    expect(row({ type: 'float | None', editable: null, default: null })).toMatchObject({ worked: false, text: 'None' })
  })
})
