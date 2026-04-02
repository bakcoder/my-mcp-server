import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { z } from 'zod'
import { InferenceClient } from '@huggingface/inference'

// Create server instance
const server = new McpServer({
    name: 'YOUR_SERVER_NAME',
    version: '1.0.0'
})

server.registerTool(
    'greet',
    {
        description: '이름과 언어를 입력하면 인사말을 반환합니다.',
        inputSchema: z.object({
            name: z.string().describe('인사할 사람의 이름'),
            language: z
                .enum(['ko', 'en'])
                .optional()
                .default('en')
                .describe('인사 언어 (기본값: en)')
        }),
        outputSchema: z.object({
            content: z
                .array(
                    z.object({
                        type: z.literal('text'),
                        text: z.string().describe('인사말')
                    })
                )
                .describe('인사말')
        })
    },
    async ({ name, language }) => {
        const greeting =
            language === 'ko'
                ? `안녕하세요, ${name}님!`
                : `Hey there, ${name}! 👋 Nice to meet you!`

        return {
            content: [
                {
                    type: 'text' as const,
                    text: greeting
                }
            ],
            structuredContent: {
                content: [
                    {
                        type: 'text' as const,
                        text: greeting
                    }
                ]
            }
        }
    }
)

server.registerTool(
    'calc',
    {
        description:
            '두 숫자와 연산자(+,-,*,/)를 입력받아 사칙연산 결과를 반환합니다.',
        inputSchema: z.object({
            left: z.number().describe('첫 번째 숫자'),
            operator: z
                .enum(['+', '-', '*', '/'])
                .describe('연산자 (+, -, *, /)'),
            right: z.number().describe('두 번째 숫자')
        }),
        outputSchema: z.object({
            content: z.array(
                z.object({
                    type: z.literal('text'),
                    text: z.string().describe('계산 결과 메시지')
                })
            ),
            result: z.number().describe('계산 결과값')
        })
    },
    async ({ left, operator, right }) => {
        if (operator === '/' && right === 0) {
            throw new Error('0으로 나눌 수 없습니다.')
        }

        const result =
            operator === '+'
                ? left + right
                : operator === '-'
                ? left - right
                : operator === '*'
                ? left * right
                : left / right
        const message = `${left} ${operator} ${right} = ${result}`

        return {
            content: [
                {
                    type: 'text' as const,
                    text: message
                }
            ],
            structuredContent: {
                content: [
                    {
                        type: 'text' as const,
                        text: message
                    }
                ],
                result
            }
        }
    }
)

server.registerTool(
    'time',
    {
        description: '현재 시간을 반환합니다.',
        inputSchema: z.object({}),
        outputSchema: z.object({
            content: z.array(
                z.object({
                    type: z.literal('text'),
                    text: z.string().describe('현재 시간 메시지')
                })
            ),
            isoTime: z.string().describe('ISO 8601 형식 현재 시간'),
            unixMs: z.number().describe('Unix epoch milliseconds')
        })
    },
    async () => {
        const now = new Date()
        const isoTime = now.toISOString()
        const unixMs = now.getTime()
        const message = `현재 시간: ${isoTime}`

        return {
            content: [
                {
                    type: 'text' as const,
                    text: message
                }
            ],
            structuredContent: {
                content: [
                    {
                        type: 'text' as const,
                        text: message
                    }
                ],
                isoTime,
                unixMs
            }
        }
    }
)

server.registerTool(
    'geocode',
    {
        description:
            '도시 이름이나 주소를 입력받아 위도·경도 좌표를 반환합니다. (Nominatim OpenStreetMap API 사용)',
        inputSchema: z.object({
            query: z.string().describe('도시 이름 또는 주소'),
            limit: z
                .number()
                .int()
                .min(1)
                .max(10)
                .optional()
                .default(5)
                .describe('최대 결과 수 (기본값: 5, 최대: 10)'),
            countrycodes: z
                .string()
                .optional()
                .describe('국가 코드 필터 (ISO 3166-1 alpha-2, 예: "kr,us")')
        }),
        outputSchema: z.object({
            content: z.array(
                z.object({
                    type: z.literal('text'),
                    text: z.string().describe('검색 결과 요약 메시지')
                })
            ),
            results: z.array(
                z.object({
                    displayName: z.string().describe('전체 주소 문자열'),
                    lat: z.number().describe('위도'),
                    lon: z.number().describe('경도'),
                    type: z.string().describe('장소 유형'),
                    importance: z.number().describe('관련도 점수')
                })
            )
        })
    },
    async ({ query, limit, countrycodes }) => {
        const params = new URLSearchParams({
            q: query,
            format: 'json',
            addressdetails: '1',
            limit: String(limit)
        })
        if (countrycodes) {
            params.set('countrycodes', countrycodes)
        }

        const response = await fetch(
            `https://nominatim.openstreetmap.org/search?${params}`,
            {
                headers: {
                    'User-Agent': 'typescript-mcp-server/1.0',
                    'Accept-Language': 'ko,en'
                }
            }
        )

        if (!response.ok) {
            throw new Error(
                `Nominatim API 오류: ${response.status} ${response.statusText}`
            )
        }

        const data = (await response.json()) as Array<{
            lat: string
            lon: string
            display_name: string
            type: string
            importance: number
        }>

        if (data.length === 0) {
            throw new Error(`"${query}"에 대한 검색 결과가 없습니다.`)
        }

        const results = data.map((item) => ({
            displayName: item.display_name,
            lat: parseFloat(item.lat),
            lon: parseFloat(item.lon),
            type: item.type,
            importance: item.importance
        }))

        const summary = results
            .map(
                (r, i) =>
                    `${i + 1}. ${r.displayName}\n   위도: ${r.lat}, 경도: ${r.lon}`
            )
            .join('\n')
        const message = `"${query}" 검색 결과 ${results.length}건:\n${summary}`

        return {
            content: [
                {
                    type: 'text' as const,
                    text: message
                }
            ],
            structuredContent: {
                content: [
                    {
                        type: 'text' as const,
                        text: message
                    }
                ],
                results
            }
        }
    }
)

function weatherCodeToDescription(code: number): string {
    const map: Record<number, string> = {
        0: '맑음',
        1: '대체로 맑음',
        2: '부분적으로 흐림',
        3: '흐림',
        45: '안개',
        48: '결빙 안개',
        51: '약한 이슬비',
        53: '보통 이슬비',
        55: '강한 이슬비',
        56: '약한 어는 이슬비',
        57: '강한 어는 이슬비',
        61: '약한 비',
        63: '보통 비',
        65: '강한 비',
        66: '약한 어는 비',
        67: '강한 어는 비',
        71: '약한 눈',
        73: '보통 눈',
        75: '강한 눈',
        77: '눈 알갱이',
        80: '약한 소나기',
        81: '보통 소나기',
        82: '강한 소나기',
        85: '약한 눈 소나기',
        86: '강한 눈 소나기',
        95: '뇌우',
        96: '약한 우박을 동반한 뇌우',
        99: '강한 우박을 동반한 뇌우'
    }
    return map[code] ?? `알 수 없음 (코드: ${code})`
}

server.registerTool(
    'get-weather',
    {
        description:
            '위도·경도와 예보 기간을 입력받아 현재 날씨와 일별 예보를 반환합니다. (Open-Meteo API 사용, API 키 불필요)',
        inputSchema: z.object({
            latitude: z
                .number()
                .min(-90)
                .max(90)
                .describe('위도 (WGS84, -90 ~ 90)'),
            longitude: z
                .number()
                .min(-180)
                .max(180)
                .describe('경도 (WGS84, -180 ~ 180)'),
            forecast_days: z
                .number()
                .int()
                .min(1)
                .max(16)
                .optional()
                .default(7)
                .describe('예보 기간 (일 수, 기본값: 7, 최대: 16)'),
            temperature_unit: z
                .enum(['celsius', 'fahrenheit'])
                .optional()
                .default('celsius')
                .describe('온도 단위 (기본값: celsius)')
        }),
        outputSchema: z.object({
            content: z.array(
                z.object({
                    type: z.literal('text'),
                    text: z.string().describe('날씨 요약 메시지')
                })
            ),
            current: z.object({
                time: z.string().describe('현재 시각'),
                temperature: z.number().describe('현재 기온'),
                apparentTemperature: z.number().describe('체감 기온'),
                humidity: z.number().describe('상대 습도 (%)'),
                weatherCode: z.number().describe('WMO 날씨 코드'),
                weatherDescription: z.string().describe('날씨 설명'),
                windSpeed: z.number().describe('풍속 (km/h)'),
                precipitation: z.number().describe('강수량 (mm)'),
                isDay: z.boolean().describe('낮 여부')
            }),
            daily: z.array(
                z.object({
                    date: z.string().describe('날짜'),
                    weatherCode: z.number().describe('WMO 날씨 코드'),
                    weatherDescription: z.string().describe('날씨 설명'),
                    tempMax: z.number().describe('최고 기온'),
                    tempMin: z.number().describe('최저 기온'),
                    precipitationSum: z.number().describe('일 강수량 합계 (mm)'),
                    windSpeedMax: z.number().describe('최대 풍속 (km/h)')
                })
            )
        })
    },
    async ({ latitude, longitude, forecast_days, temperature_unit }) => {
        const params = new URLSearchParams({
            latitude: String(latitude),
            longitude: String(longitude),
            current: [
                'temperature_2m',
                'apparent_temperature',
                'relative_humidity_2m',
                'weather_code',
                'wind_speed_10m',
                'precipitation',
                'is_day'
            ].join(','),
            daily: [
                'weather_code',
                'temperature_2m_max',
                'temperature_2m_min',
                'precipitation_sum',
                'wind_speed_10m_max'
            ].join(','),
            forecast_days: String(forecast_days),
            temperature_unit,
            wind_speed_unit: 'kmh',
            timezone: 'auto'
        })

        const response = await fetch(
            `https://api.open-meteo.com/v1/forecast?${params}`
        )

        if (!response.ok) {
            const err = (await response.json()) as { reason?: string }
            throw new Error(
                `Open-Meteo API 오류: ${err.reason ?? response.statusText}`
            )
        }

        const data = (await response.json()) as {
            current: {
                time: string
                temperature_2m: number
                apparent_temperature: number
                relative_humidity_2m: number
                weather_code: number
                wind_speed_10m: number
                precipitation: number
                is_day: number
            }
            daily: {
                time: string[]
                weather_code: number[]
                temperature_2m_max: number[]
                temperature_2m_min: number[]
                precipitation_sum: number[]
                wind_speed_10m_max: number[]
            }
        }

        const unit = temperature_unit === 'fahrenheit' ? '°F' : '°C'

        const current = {
            time: data.current.time,
            temperature: data.current.temperature_2m,
            apparentTemperature: data.current.apparent_temperature,
            humidity: data.current.relative_humidity_2m,
            weatherCode: data.current.weather_code,
            weatherDescription: weatherCodeToDescription(
                data.current.weather_code
            ),
            windSpeed: data.current.wind_speed_10m,
            precipitation: data.current.precipitation,
            isDay: data.current.is_day === 1
        }

        const daily = data.daily.time.map((date, i) => ({
            date,
            weatherCode: data.daily.weather_code[i],
            weatherDescription: weatherCodeToDescription(
                data.daily.weather_code[i]
            ),
            tempMax: data.daily.temperature_2m_max[i],
            tempMin: data.daily.temperature_2m_min[i],
            precipitationSum: data.daily.precipitation_sum[i],
            windSpeedMax: data.daily.wind_speed_10m_max[i]
        }))

        const forecastLines = daily
            .map(
                (d) =>
                    `  ${d.date}: ${d.weatherDescription}, 최고 ${d.tempMax}${unit} / 최저 ${d.tempMin}${unit}, 강수 ${d.precipitationSum}mm`
            )
            .join('\n')

        const message =
            `[현재 날씨] (${current.time})\n` +
            `  날씨: ${current.weatherDescription}\n` +
            `  기온: ${current.temperature}${unit} (체감 ${current.apparentTemperature}${unit})\n` +
            `  습도: ${current.humidity}%, 풍속: ${current.windSpeed}km/h, 강수: ${current.precipitation}mm\n\n` +
            `[${forecast_days}일 예보]\n` +
            forecastLines

        return {
            content: [
                {
                    type: 'text' as const,
                    text: message
                }
            ],
            structuredContent: {
                content: [
                    {
                        type: 'text' as const,
                        text: message
                    }
                ],
                current,
                daily
            }
        }
    }
)

const SERVER_START_TIME = new Date().toISOString()

server.registerResource(
    'server-info',
    'server://info',
    {
        title: '서버 정보',
        description: '서버 이름, 버전, 등록된 툴 목록, 시작 시각을 반환합니다.',
        mimeType: 'application/json'
    },
    async (uri) => {
        const info = {
            name: 'YOUR_SERVER_NAME',
            version: '1.0.0',
            tools: ['greet', 'calc', 'time', 'geocode', 'get-weather'],
            startedAt: SERVER_START_TIME
        }
        return {
            contents: [
                {
                    uri: uri.href,
                    text: JSON.stringify(info, null, 2),
                    mimeType: 'application/json'
                }
            ]
        }
    }
)

server.registerResource(
    'server-status',
    'server://status',
    {
        title: '서버 런타임 상태',
        description:
            '현재 시각, 프로세스 업타임, Node.js 버전, 메모리 사용량을 반환합니다.',
        mimeType: 'application/json'
    },
    async (uri) => {
        const mem = process.memoryUsage()
        const toMB = (bytes: number) =>
            Math.round((bytes / 1024 / 1024) * 100) / 100

        const status = {
            status: 'ok',
            currentTime: new Date().toISOString(),
            uptimeSeconds: Math.round(process.uptime()),
            nodeVersion: process.version,
            memoryUsage: {
                rss: toMB(mem.rss),
                heapUsed: toMB(mem.heapUsed),
                heapTotal: toMB(mem.heapTotal),
                unit: 'MB'
            }
        }
        return {
            contents: [
                {
                    uri: uri.href,
                    text: JSON.stringify(status, null, 2),
                    mimeType: 'application/json'
                }
            ]
        }
    }
)

async function blobToBase64(blob: Blob): Promise<string> {
    const arrayBuffer = await blob.arrayBuffer()
    return Buffer.from(arrayBuffer).toString('base64')
}

server.registerTool(
    'generate-image',
    {
        description:
            'HuggingFace Inference API를 사용해 텍스트 프롬프트로 이미지를 생성합니다. (모델: black-forest-labs/FLUX.1-schnell, 환경변수 HF_TOKEN 필요)',
        inputSchema: z.object({
            prompt: z.string().describe('이미지 생성 프롬프트'),
            num_inference_steps: z
                .number()
                .int()
                .min(1)
                .max(10)
                .optional()
                .default(4)
                .describe('추론 스텝 수 (기본값: 4, 범위: 1~10)')
        })
    },
    async ({ prompt, num_inference_steps }) => {
        const token = process.env.HF_TOKEN
        if (!token) {
            return {
                content: [
                    {
                        type: 'text' as const,
                        text: 'HF_TOKEN 환경변수가 설정되지 않았습니다. Hugging Face 액세스 토큰을 HF_TOKEN 환경변수로 설정해주세요.'
                    }
                ]
            }
        }

        try {
            const client = new InferenceClient(token)
            const imageBlob = await client.textToImage(
                {
                    provider: 'together',
                    model: 'black-forest-labs/FLUX.1-schnell',
                    inputs: prompt,
                    parameters: { num_inference_steps }
                },
                { outputType: 'blob' }
            )
            const base64 = await blobToBase64(imageBlob)

            return {
                content: [
                    {
                        type: 'image' as const,
                        data: base64,
                        mimeType: 'image/png'
                    }
                ]
            }
        } catch (error) {
            const message =
                error instanceof Error ? error.message : String(error)
            return {
                content: [
                    {
                        type: 'text' as const,
                        text: `이미지 생성 실패: ${message}`
                    }
                ]
            }
        }
    }
)

server.registerPrompt(
    'code-review',
    {
        title: '코드 리뷰',
        description:
            '코드와 언어를 입력받아 품질·버그·성능·모범 사례 관점에서 리뷰를 요청하는 프롬프트를 생성합니다.',
        argsSchema: {
            code: z.string().describe('리뷰할 코드'),
            language: z
                .string()
                .optional()
                .describe('프로그래밍 언어 (예: TypeScript, Python)')
        }
    },
    ({ code, language }) => {
        const lang = language ?? 'unknown'
        return {
            messages: [
                {
                    role: 'user' as const,
                    content: {
                        type: 'text' as const,
                        text:
                            `다음 ${lang} 코드를 리뷰해주세요:\n\n` +
                            `다음 항목들을 중점적으로 검토해 주세요:\n` +
                            `1. 코드 품질 및 가독성\n` +
                            `2. 잠재적 버그 또는 오류\n` +
                            `3. 성능 개선 가능성\n` +
                            `4. 모범 사례(Best Practices) 준수 여부\n` +
                            `5. 개선 제안\n\n` +
                            `\`\`\`${lang}\n${code}\n\`\`\``
                    }
                }
            ]
        }
    }
)

server
    .connect(new StdioServerTransport())
    .catch(console.error)
    .then(() => {
        console.log('MCP server started')
    })
