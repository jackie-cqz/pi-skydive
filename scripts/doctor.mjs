import { doctor } from '../drivers/runtime.mjs'
const result = await doctor(process.argv[2] === '--request')
console.log(JSON.stringify(result, null, 2))
if (!result.ready && result.status !== 'requested') process.exitCode = 1
