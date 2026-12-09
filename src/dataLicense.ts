export const DATA_LICENSE_OPTIONS = [
  {
    value: 'CC-BY-4.0',
    label: 'CC BY 4.0',
    uri: 'https://creativecommons.org/licenses/by/4.0/',
    title: 'Creative Commons Attribution 4.0 International',
  },
  {
    value: 'CC-BY-NC-4.0',
    label: 'CC BY-NC 4.0',
    uri: 'https://creativecommons.org/licenses/by-nc/4.0/',
    title: 'Creative Commons Attribution-NonCommercial 4.0 International',
  },
  {
    value: 'CC0-1.0',
    label: 'CC0 1.0',
    uri: 'https://creativecommons.org/publicdomain/zero/1.0/',
    title: 'CC0 1.0 Universal',
  },
  {
    value: 'not-public',
    label: '不公开',
    uri: null,
    title: '不公开数据',
  },
] as const

export type DataLicense = (typeof DATA_LICENSE_OPTIONS)[number]['value']
