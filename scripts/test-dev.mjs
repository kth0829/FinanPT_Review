// Run the same application with separate Next caches and loopback Firebase endpoints.
process.env.NEXT_PUBLIC_FINANPT_PROFILE="test";
process.env.NEXT_PUBLIC_USE_FIREBASE_EMULATORS="true";
process.env.GEMINI_API_KEY="";
process.env.GOOGLE_API_KEY="";
process.argv.splice(2,process.argv.length-2,"dev","-H","127.0.0.1","-p","13000");
await import("next/dist/bin/next");
