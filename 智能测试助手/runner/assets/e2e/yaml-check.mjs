import {readFileSync} from 'node:fs'
import {inspectYaml} from './yaml.ts'
const rows=JSON.parse(readFileSync(0,'utf8'))
process.stdout.write(JSON.stringify(rows.map(row=>{
 try{return inspectYaml(row)}catch(error){return {error:error.message}}
})))
