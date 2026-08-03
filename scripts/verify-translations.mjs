import assert from 'node:assert/strict'
import { SCADA_TRANSLATIONS } from '../src/data/scadaTranslations.ts'
import { normalizeSearchText } from '../src/lib/searchNormalization.ts'

function searchable(name) {
  const entry = SCADA_TRANSLATIONS[name]
  assert.ok(entry, `missing SCADA translation for ${name}`)
  return [entry.zh, ...entry.aliases]
    .flatMap((value) => [value.toLowerCase(), normalizeSearchText(value)])
    .join('\n')
}

function assertQueries(name, queries) {
  const text = searchable(name)
  for (const query of queries) {
    assert.ok(text.includes(normalizeSearchText(query)), `${name} should match ${query}`)
  }
}

assertQueries('A_YawBrakeOverPressureReducedBrakeStopLevelOutOfRange', ['半泄', '半刹'])
assertQueries('A_YawSoftstarterProtectionOkOutOfRange', ['偏航软起', '偏航软启'])
assertQueries('CI_AtechPitchCabinetTemperatureTooLow1', ['轴1', '轴一', '桨叶1', '桨叶一', '桨1', '桨一'])
assertQueries('CI_PcsErrorInu', ['机侧变频器', '机侧变流器', '转子侧变流器', '转子侧变频器', '变频器转子侧', '变频器机侧'])
assertQueries('CI_PcsErrorIsu', ['网侧变频器', '网侧变流器', '变频器网侧'])

const corrected = SCADA_TRANSLATIONS.A_AtechPitchConverterCabinetFanError1OutOfRange
assert.ok(corrected.zh.includes('风扇'), 'corrected SCADA wording should be displayed')
assert.ok(corrected.aliases.some((value) => value.includes('风速')), 'original SCADA wording should remain searchable')

const equivalenceGroups = [
  ['半泄', '半刹'],
  ['偏航软起', '偏航软启'],
  ['轴1', '轴一', '桨叶1', '桨叶一', '桨1', '桨一'],
  ['机侧变频器', '机侧变流器', '转子侧变流器', '转子侧变频器', '变频器转子侧', '变频器机侧'],
  ['网侧变频器', '网侧变流器', '变频器网侧'],
]
for (const group of equivalenceGroups) {
  const normalized = group.map(normalizeSearchText)
  assert.ok(normalized.every((value) => value === normalized[0]), `synonym group is not equivalent: ${group.join(', ')}`)
}

console.log(`Translation compatibility checks passed (${Object.keys(SCADA_TRANSLATIONS).length} SCADA entries).`)
