import { describe, expect, it } from "vitest";
import {
  buildArdourTakesManifest,
  extractArdourTrackTakes,
  parseArdourSessionXml,
  selectRecommendedTake,
} from "../index.js";

const SAMPLE_ARDOUR_MULTI_TAKE_XML = `<?xml version="1.0" encoding="UTF-8"?>
<Session version="7003" name="vocal-takes-demo" sample-rate="48000" modified-with="Ardour 8.6">
  <Sources>
    <Source name="Lead Vocal-1%L.wav" type="audio" id="src-1" origin="Lead Vocal-1%L.wav"/>
    <Source name="Lead Vocal-2%L.wav" type="audio" id="src-2" origin="Lead Vocal-2%L.wav"/>
    <Source name="Lead Vocal-3%L.wav" type="audio" id="src-3" origin="Lead Vocal-3%L.wav"/>
    <Source name="Acoustic Guitar-1.wav" type="audio" id="src-4" origin="Acoustic Guitar-1.wav"/>
  </Sources>
  <Routes>
    <Route id="rt-master" name="Master" default-type="audio">
      <PresentationInfo flags="MasterOut"/>
    </Route>
    <Route id="rt-vocal" name="Lead Vocal" default-type="audio">
      <Diskstream playlist="Lead Vocal.2"/>
    </Route>
    <Route id="rt-gtr" name="Acoustic Guitar" default-type="audio">
      <Diskstream playlist="Acoustic Guitar"/>
    </Route>
  </Routes>
  <Playlists>
    <Playlist id="pl-vox-active" name="Lead Vocal.2" type="audio" orig-track-id="rt-vocal">
      <Region id="reg-v2-1" name="Verse-Take2" position="a0" length="a192000" muted="0" source-0="src-2"/>
      <Region id="reg-v2-2" name="Chorus-Take2" position="a192000" length="a240000" muted="0" source-0="src-2"/>
      <Region id="reg-v2-muted" name="Scratch-Muted" position="a0" length="a48000" muted="1" source-0="src-2"/>
    </Playlist>
    <Playlist id="pl-gtr-active" name="Acoustic Guitar" type="audio" orig-track-id="rt-gtr">
      <Region id="reg-g1" name="Gtr-Main" position="0" length="480000" muted="0" source-0="src-4"/>
    </Playlist>
  </Playlists>
  <UnusedPlaylists>
    <Playlist id="pl-vox-take1" name="Lead Vocal" type="audio" orig-track-id="rt-vocal">
      <Region id="reg-v1-1" name="Verse-Take1" position="a0" length="a144000" muted="0" source-0="src-1"/>
    </Playlist>
    <Playlist id="pl-vox-take3" name="Lead Vocal.3" type="audio" orig-track-id="rt-vocal">
      <Region id="reg-v3-1" name="Alt-Take3" position="a48000" length="a288000" muted="0" source-0="src-3"/>
    </Playlist>
  </UnusedPlaylists>
</Session>`;

describe("Phase 3 Ardour Playlist Multi-Take Recording Manager (Read-Only)", () => {
  it("parses active <Playlists> and backup <UnusedPlaylists> with Ardour 8 sample positions, muted regions, and durations", () => {
    const parsed = parseArdourSessionXml(SAMPLE_ARDOUR_MULTI_TAKE_XML);
    const manifest = buildArdourTakesManifest(parsed);

    expect(manifest.sessionName).toBe("vocal-takes-demo");
    expect(manifest.sampleRate).toBe(48000);
    expect(manifest.totalTracksWithTakes).toBe(2);
    expect(manifest.vocalTrackCount).toBe(1);
    expect(manifest.totalTakePlaylists).toBe(4);

    // Vocal track should be prioritized first
    const vocalGroup = manifest.trackGroups[0]!;
    expect(vocalGroup.trackName).toBe("Lead Vocal");
    expect(vocalGroup.isVocalLike).toBe(true);
    expect(vocalGroup.takeCount).toBe(3);
    expect(vocalGroup.activePlaylistName).toBe("Lead Vocal.2");

    // Active take comes first with exact audible region count & duration (192000+240000)/48000 = 9.0s (muted region excluded)
    const activeTake = vocalGroup.takes[0]!;
    expect(activeTake.isActiveTake).toBe(true);
    expect(activeTake.isUnusedPlaylist).toBe(false);
    expect(activeTake.playlistName).toBe("Lead Vocal.2");
    expect(activeTake.regionCount).toBe(3);
    expect(activeTake.audibleRegionCount).toBe(2);
    expect(activeTake.totalDurationSec).toBe(9);
    expect(activeTake.sourceFiles).toEqual(["Lead Vocal-2%L.wav"]);

    // Backup takes from <UnusedPlaylists> marked isUnusedPlaylist=true
    const backupNames = vocalGroup.takes.slice(1).map((t) => t.playlistName);
    expect(backupNames).toEqual(["Lead Vocal", "Lead Vocal.3"]);
    expect(vocalGroup.takes.slice(1).every((t) => t.isUnusedPlaylist && !t.isActiveTake)).toBe(true);
  });

  it("recommends active take when audible, and falls back to longest audible backup take when active playlist is empty/muted", () => {
    const parsed = parseArdourSessionXml(SAMPLE_ARDOUR_MULTI_TAKE_XML);
    const groups = extractArdourTrackTakes(parsed);
    const vocalGroup = groups.find((g) => g.trackName === "Lead Vocal")!;

    const recActive = selectRecommendedTake(vocalGroup);
    expect(recActive.recommended?.playlistName).toBe("Lead Vocal.2");
    expect(recActive.reason).toContain("当前激活 Playlist");

    // Simulate active playlist having all regions muted -> must recommend longest backup take (Lead Vocal.3 = 6.0s vs 3.0s)
    const mutedActiveGroup = {
      ...vocalGroup,
      takes: vocalGroup.takes.map((t) =>
        t.isActiveTake ? { ...t, audibleRegionCount: 0, totalDurationSec: 0 } : t,
      ),
    };
    const recFallback = selectRecommendedTake(mutedActiveGroup);
    expect(recFallback.recommended?.playlistName).toBe("Lead Vocal.3");
    expect(recFallback.reason).toContain("建议在 Ardour 中切至备用 Take");

    // Empty group degrades gracefully
    const recEmpty = selectRecommendedTake({ ...vocalGroup, takes: [], takeCount: 0 });
    expect(recEmpty.recommended).toBeNull();
  });
});
