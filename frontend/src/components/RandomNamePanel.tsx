'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { App, Button, Card, Input, Radio, Select, Tag, Tooltip } from 'antd'
import { CopyOutlined, DownloadOutlined, ReloadOutlined, AppstoreAddOutlined } from '@ant-design/icons'
import {
  chineseGivenNames,
  compoundSurnames,
  generatorPools,
  japaneseNames,
  levelPools,
  singleSurnames,
  westernNames,
} from './randomGeneratorData'

type Category = 'person' | 'place' | 'technique' | 'faction' | 'level' | 'sect' | 'deity' | 'misc'
type SurnameType = 'random' | 'single' | 'compound'
type Gender = 'random' | 'male' | 'female'
type GivenNameLength = 'random' | 'one' | 'two'

interface RandomNamePanelProps {
  onInsert?: (text: string) => void
}

const categoryOptions = [
  { label: '人名', value: 'person' },
  { label: '地名', value: 'place' },
  { label: '功法', value: 'technique' },
  { label: '势力', value: 'faction' },
  { label: '等级', value: 'level' },
  { label: '门派', value: 'sect' },
  { label: '神祇', value: 'deity' },
  { label: '杂项', value: 'misc' },
]

const variantOptions: Record<Exclude<Category, 'person'>, Array<{ label: string, value: string }>> = {
  place: [{ label: '东方', value: 'east' }, { label: '西方', value: 'west' }, { label: '奇幻', value: 'fantasy' }],
  technique: [{ label: '玄幻招式', value: 'xuanhuan' }, { label: '奇幻魔法', value: 'magic' }, { label: '武侠招式', value: 'wuxia' }],
  faction: [{ label: '修仙势力', value: 'cultivation' }, { label: '武林势力', value: 'martial' }, { label: '西方组织', value: 'western' }],
  level: [{ label: '修仙境界', value: 'cultivation' }, { label: '武道境界', value: 'martial' }, { label: '魔法等级', value: 'magic' }],
  sect: [{ label: '武侠', value: 'wuxia' }, { label: '奇幻', value: 'fantasy' }],
  deity: [{ label: '东方神', value: 'east' }, { label: '西方神', value: 'west' }, { label: '日本神', value: 'japan' }],
  misc: [{ label: '仙禽异兽', value: 'beast' }, { label: '灵丹妙药', value: 'pill' }, { label: '西幻魔兽', value: 'monster' }, { label: '招式秘籍', value: 'manual' }, { label: '天材地宝', value: 'treasure' }, { label: '武器法宝', value: 'weapon' }],
}

const defaultVariants: Record<Category, string> = {
  person: 'china',
  place: 'east',
  technique: 'xuanhuan',
  faction: 'cultivation',
  level: 'cultivation',
  sect: 'wuxia',
  deity: 'east',
  misc: 'beast',
}

const pickRandom = <T,>(items: T[]): T => items[Math.floor(Math.random() * items.length)]
const shuffle = <T,>(items: T[]) => [...items].sort(() => Math.random() - 0.5)

const combinePool = (pool: { prefix: string[], suffix: string[] }, customSuffix = '') => {
  return `${pickRandom(pool.prefix)}${customSuffix.trim() || pickRandom(pool.suffix)}`
}

export default function RandomNamePanel({ onInsert }: RandomNamePanelProps) {
  const { message } = App.useApp()
  const [category, setCategory] = useState<Category>('person')
  const [variant, setVariant] = useState(defaultVariants.person)
  const [surnameType, setSurnameType] = useState<SurnameType>('random')
  const [gender, setGender] = useState<Gender>('random')
  const [givenNameLength, setGivenNameLength] = useState<GivenNameLength>('random')
  const [fixedText, setFixedText] = useState('')
  const [results, setResults] = useState<string[]>([])

  const currentVariantOptions = useMemo(
    () => category === 'person' ? [] : variantOptions[category],
    [category],
  )

  const generatePerson = useCallback(() => {
    const actualGender = gender === 'random' ? (Math.random() < 0.5 ? 'male' : 'female') : gender
    if (variant === 'japan') {
      return `${fixedText.trim() || pickRandom(japaneseNames.surnames)}${pickRandom(japaneseNames[actualGender])}`
    }
    if (variant === 'western') {
      return `${pickRandom(westernNames[actualGender])}·${fixedText.trim() || pickRandom(westernNames.surnames)}`
    }

    const surname = fixedText.trim() || (
      surnameType === 'single'
        ? pickRandom(singleSurnames)
        : surnameType === 'compound'
          ? pickRandom(compoundSurnames)
          : Math.random() < 0.84 ? pickRandom(singleSurnames) : pickRandom(compoundSurnames)
    )
    const actualLength = givenNameLength === 'random' ? (Math.random() < 0.2 ? 'one' : 'two') : givenNameLength
    return `${surname}${pickRandom(chineseGivenNames[actualGender][actualLength])}`
  }, [fixedText, gender, givenNameLength, surnameType, variant])

  const generateOne = useCallback(() => {
    if (category === 'person') return generatePerson()
    if (category === 'level') return pickRandom(levelPools[variant as keyof typeof levelPools])
    if (category === 'deity') return pickRandom(generatorPools.deity[variant as keyof typeof generatorPools.deity])

    const pools = generatorPools[category] as Record<string, { prefix: string[], suffix: string[] }>
    return combinePool(pools[variant], category === 'place' ? fixedText : '')
  }, [category, fixedText, generatePerson, variant])

  const regenerate = useCallback(() => {
    if (category === 'level') {
      setResults(shuffle(levelPools[variant as keyof typeof levelPools]).slice(0, 18))
      return
    }
    if (category === 'deity') {
      setResults(shuffle(generatorPools.deity[variant as keyof typeof generatorPools.deity]).slice(0, 18))
      return
    }

    const generated = new Set<string>()
    let attempts = 0
    while (generated.size < 18 && attempts < 500) {
      generated.add(generateOne())
      attempts += 1
    }
    setResults(Array.from(generated))
  }, [category, generateOne, variant])

  useEffect(() => {
    regenerate()
  }, [regenerate])

  const changeCategory = (nextCategory: Category) => {
    setCategory(nextCategory)
    setVariant(defaultVariants[nextCategory])
    setFixedText('')
  }

  const copyResult = async (result: string) => {
    try {
      await navigator.clipboard.writeText(result)
      message.success(`已复制：${result}`)
    } catch {
      message.error('复制失败')
    }
  }

  const insertRandomResult = () => {
    const result = pickRandom(results)
    onInsert?.(result)
    message.success(`已插入：${result}`)
  }

  return (
    <Card
      title={<span><AppstoreAddOutlined className="mr-2" />随机生成</span>}
      extra={<Button size="small" icon={<ReloadOutlined />} onClick={regenerate}>换一批</Button>}
      styles={{ body: { padding: 14 } }}
    >
      <div className="space-y-4">
        <div>
          <div className="mb-1.5 text-xs text-gray-500">类别</div>
          <Select
            className="w-full"
            value={category}
            options={categoryOptions}
            onChange={changeCategory}
          />
        </div>

        {category === 'person' ? (
          <>
            <div>
              <div className="mb-1.5 text-xs text-gray-500">国家</div>
              <Radio.Group
                optionType="button"
                size="small"
                value={variant}
                onChange={(event) => {
                  setVariant(event.target.value)
                  setFixedText('')
                }}
                options={[
                  { label: '中国', value: 'china' },
                  { label: '日本', value: 'japan' },
                  { label: '西方', value: 'western' },
                ]}
              />
            </div>
            {variant === 'china' && (
              <div>
                <div className="mb-1.5 text-xs text-gray-500">姓氏类型</div>
                <Radio.Group
                  optionType="button"
                  size="small"
                  value={surnameType}
                  onChange={(event) => setSurnameType(event.target.value)}
                  options={[
                    { label: '随机', value: 'random' },
                    { label: '单姓', value: 'single' },
                    { label: '复姓', value: 'compound' },
                  ]}
                />
              </div>
            )}
            <Input
              allowClear
              maxLength={variant === 'western' ? 12 : 4}
              placeholder="指定姓氏，可不填"
              value={fixedText}
              onChange={(event) => setFixedText(event.target.value)}
            />
            <div>
              <div className="mb-1.5 text-xs text-gray-500">性别</div>
              <Radio.Group
                optionType="button"
                size="small"
                value={gender}
                onChange={(event) => setGender(event.target.value)}
                options={[
                  { label: '随机', value: 'random' },
                  { label: '男', value: 'male' },
                  { label: '女', value: 'female' },
                ]}
              />
            </div>
            {variant === 'china' && (
              <div>
                <div className="mb-1.5 text-xs text-gray-500">名字字数</div>
                <Radio.Group
                  optionType="button"
                  size="small"
                  value={givenNameLength}
                  onChange={(event) => setGivenNameLength(event.target.value)}
                  options={[
                    { label: '随机', value: 'random' },
                    { label: '一字', value: 'one' },
                    { label: '二字', value: 'two' },
                  ]}
                />
              </div>
            )}
          </>
        ) : (
          <div>
            <div className="mb-1.5 text-xs text-gray-500">
              {category === 'place' ? '位置' : category === 'misc' ? '内容类型' : '类型'}
            </div>
            <Select
              className="w-full"
              value={variant}
              options={currentVariantOptions}
              onChange={setVariant}
            />
            {category === 'place' && (
              <Input
                allowClear
                className="mt-2"
                maxLength={8}
                placeholder="指定后缀，可不填"
                value={fixedText}
                onChange={(event) => setFixedText(event.target.value)}
              />
            )}
          </div>
        )}

        <div>
          <div className="mb-1.5 text-xs text-gray-500">生成结果</div>
          <div className="grid grid-cols-2 gap-2">
            {results.map((result) => (
              <Tooltip key={result} title="点击复制">
                <Tag
                  className="!m-0 flex min-h-9 cursor-pointer items-center justify-between whitespace-normal !px-2 !py-1.5"
                  onClick={() => copyResult(result)}
                >
                  <span className="min-w-0 break-all">{result}</span>
                  <CopyOutlined className="ml-1 shrink-0 text-gray-400" />
                </Tag>
              </Tooltip>
            ))}
          </div>
        </div>

        <div className="sticky bottom-0 flex gap-2 bg-white pt-1">
          <Button type="primary" block icon={<ReloadOutlined />} onClick={regenerate}>
            随机生成
          </Button>
          <Tooltip title={onInsert ? '随机选择一项并插入编辑器' : '编辑器不可用'}>
            <Button
              icon={<DownloadOutlined />}
              disabled={!onInsert || results.length === 0}
              onClick={insertRandomResult}
            >
              插入
            </Button>
          </Tooltip>
        </div>
      </div>
    </Card>
  )
}
