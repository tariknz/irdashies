/** The sim's active broadcast camera. Null fields before the first frame. */
export interface CameraStateSnapshot {
  /** CamCarIdx: the car the camera is pointed at. */
  carIdx: number | null;
  /** CamGroupNumber: matches a session CameraInfo group's GroupNum. */
  groupNum: number | null;
  /** CamCameraNumber within the group. */
  cameraNum: number | null;
  version: number;
}
