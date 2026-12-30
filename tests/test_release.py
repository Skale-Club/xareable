"""Exercise release handoff without Docker, provider accounts or a real proxy."""
import json
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch, call

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "deploy" / "coolify"))
import promote
import release


class ReleaseTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.route = Path(tmp.name) / "live.yaml"
        self.previous = json.dumps(promote.config("xareable-web-" + "c"*12)).encode()
        self.route.write_bytes(self.previous)
        self.revision = "b"*40
        self.name = "xareable-web-" + "a"*12
        self.source = {"Name": "/app-"+promote.PROJECT+"-next", "Id":"a"*64, "State":{"Running":True},
            "NetworkSettings":{"Networks":{"coolify":{"IPAddress":"127.0.0.1"}}},
            "Config":{"Env":["SOURCE_COMMIT="+self.revision], "Image":promote.IMAGE+":"+self.revision}}
        for p in (patch.object(promote,"ROOT",Path(tmp.name)),patch.object(promote,"ROUTE",self.route), patch.object(promote,"inspect",return_value=self.source),
                  patch.object(promote,"docker",return_value="abcd"), patch.object(promote.time,"sleep"),
                  patch.object(promote,"web_copy",return_value=self.name)):
            p.start()
            self.addCleanup(p.stop)

    def test_bad_candidate_keeps_previous(self):
        with patch.object(promote,"probe",side_effect=RuntimeError):
            with self.assertRaises(RuntimeError):
                promote.promote()
        self.assertEqual(self.route.read_bytes(),self.previous)

    def test_failed_public_probe_reverts(self):
        checks = []
        def probe(_url, _sha, via_proxy=False):
            if via_proxy:
                checks.append(self.name in self.route.read_text())
                raise RuntimeError("handler failed")
        with patch.object(promote,"probe",side_effect=probe):
            with self.assertRaises(RuntimeError):
                promote.promote()
        self.assertEqual(checks,[True]*8)
        self.assertEqual(self.route.read_bytes(),self.previous)

    def test_unpinned_candidate_cannot_take_traffic(self):
        self.source["Config"]["Image"]=promote.IMAGE+":latest"
        with self.assertRaises(RuntimeError):
            promote.promote()
        self.assertEqual(self.route.read_bytes(),self.previous)

    def test_once_and_two_consecutive_successes(self):
        with patch.dict(release.os.environ, {"APP_UUID":"fixture","GITHUB_SHA":self.revision,"COOLIFY_TOKEN":"fixture"}), \
                patch.object(release,"api") as api, patch.object(release,"web_ready",side_effect=[True,False,True,True]) as ready:
            release.release()
        self.assertEqual(ready.call_count,4)
        self.assertEqual(api.call_count,2)
        self.assertEqual(api.call_args_list[-1],call("deploy?uuid=fixture","POST"))


if __name__ == "__main__":
    unittest.main()
