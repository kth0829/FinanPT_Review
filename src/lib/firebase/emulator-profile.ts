// Each profile has its own Auth process as well as its own Firestore project.
export const testProfile=process.env.NEXT_PUBLIC_FINANPT_PROFILE==="test" || process.env.NODE_ENV==="test";
export const projectId=testProfile?"demo-finanpt-test":"demo-finanpt";
export const authPort=testProfile?19099:9099;
export const firestorePort=testProfile?18080:8080;
export const storagePort=testProfile?19199:9199;
export const authOrigin="http://127.0.0.1:"+authPort;
export const firestoreOrigin="http://127.0.0.1:"+firestorePort;
