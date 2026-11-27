import tempfile

from django.test import TestCase, override_settings

from . import tests as workflow
from . import test_integrated_20261026 as profile_fixtures


class OwnPhotoTests(TestCase):
    def setUp(self):
        workflow.WorkflowTests.setUp(self)
        folder=tempfile.TemporaryDirectory();self.addCleanup(folder.cleanup)
        media=override_settings(MEDIA_ROOT=folder.name);media.enable();self.addCleanup(media.disable)
    image=profile_fixtures.ProfileAndAvatarTests.image

    def test_technician_can_change_only_own_photo_without_user_management(self):
        self.api.force_authenticate(self.tech)
        before=(self.tech.role,self.tech.permission_overrides.copy(),self.admin.avatar_revision)
        result=self.api.patch("/api/profile/photo/",{"avatar_expected":None,"avatar_upload":self.image()},format="json")
        self.assertEqual(result.status_code,200,result.data)
        self.assertEqual(result.data["id"],self.tech.pk)
        self.assertIsNotNone(result.data["avatar_revision"])
        self.tech.refresh_from_db();self.admin.refresh_from_db()
        self.assertEqual((self.tech.role,self.tech.permission_overrides,self.admin.avatar_revision),before)
        self.assertEqual(self.api.patch("/api/profile/photo/",{"id":self.admin.pk,"avatar_upload":self.image()},format="json").status_code,400)
        self.assertEqual(self.api.patch("/api/profile/photo/",{"role":"admin"},format="json").status_code,400)
        self.assertEqual(self.api.patch(f"/api/users/{self.admin.pk}/",{"avatar_upload":self.image()},format="json").status_code,403)
        revision=result.data["avatar_revision"]
        self.assertEqual(self.api.patch("/api/profile/photo/",{"avatar_expected":None,"avatar_remove":True},format="json").status_code,400)
        self.assertEqual(self.api.patch("/api/profile/photo/",{"avatar_expected":revision,"avatar_remove":True},format="json").status_code,200)
        self.assertIsNone(self.api.get("/api/profile/photo/").data["avatar_url"])
