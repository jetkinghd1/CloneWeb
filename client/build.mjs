import tailwind from "bun-plugin-tailwind";
const result=await Bun.build({entrypoints:["client/index.html"],outdir:"client/dist",minify:true,plugins:[tailwind],define:{"process.env.NODE_ENV":'"production"'}});
if(!result.success)throw new AggregateError(result.logs);
const css=result.outputs.find(o=>o.path.endsWith(".css"));
if(!css || !(await css.text()).includes(".flex{"))throw Error("Missing Tailwind utilities");
