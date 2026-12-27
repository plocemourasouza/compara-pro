/**
 * "É o banco local?" decidido pela URL interpretada, não por regex: o driver
 * `pg` honra `?host=`/`?port=`, que sobrepõem o que aparece antes da `?`.
 */
const LOCAL_HOSTS = ["localhost", "127.0.0.1"];
const LOCAL_PORT = "5435";
const OVERRIDE_PARAMS = ["host", "hostaddr", "port"];

function isLocalDatabaseUrl(value) {
	let url;
	try {
		url = new URL(value);
	} catch {
		return false;
	}
	return (
		LOCAL_HOSTS.includes(url.hostname) &&
		url.port === LOCAL_PORT &&
		!OVERRIDE_PARAMS.some((param) => url.searchParams.has(param))
	);
}

module.exports = { isLocalDatabaseUrl };
