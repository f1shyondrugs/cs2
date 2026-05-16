import { refreshData } from "../server/services/data.js";

refreshData()
  .then(() => console.log("Data refreshed"))
  .catch(console.error);
