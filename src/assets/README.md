# Field assets

The game embeds these derived assets in its offline bundle. No models,
textures or conversion tools are fetched during play.

## Sources and rights

The following meshes and materials come from [Poly Haven](https://polyhaven.com/license)
under CC0. Names on the left match the files in `field/`.

| In-game asset | Source |
| --- | --- |
| barrier | [Concrete Road Barrier 02](https://polyhaven.com/a/concrete_road_barrier_02) |
| crate | [Wooden Crate 01](https://polyhaven.com/a/wooden_crate_01) |
| drum | [Barrel 03](https://polyhaven.com/a/barrel_03) |
| pistol | [Service Pistol](https://polyhaven.com/a/service_pistol) |
| rifle | [Bolt Action Rifle 7.62](https://polyhaven.com/a/bolt_action_rifle_7_62) |
| wall | [White Plaster Rough 01](https://polyhaven.com/a/white_plaster_rough_01) |
| slab | [Concrete Wall 004](https://polyhaven.com/a/concrete_wall_004) |
| blue | [Blue Plaster Weathered](https://polyhaven.com/a/blue_plaster_weathered) |
| red | [Red Plaster Weathered](https://polyhaven.com/a/red_plaster_weathered) |
| boards | [Wood Planks Grey](https://polyhaven.com/a/wood_planks_grey) |
| asphalt | [Worn Asphalt](https://polyhaven.com/a/worn_asphalt) |
| sand | [Sand 01](https://polyhaven.com/a/sand_01) |
| cloth | [Denim Fabric 03](https://polyhaven.com/a/denim_fabric_03) |
| steel | [Rusty Metal 02](https://polyhaven.com/a/rusty_metal_02) |

The following models are adapted from Tevy's CC0 1.0 glTF releases.
The compact weapon is a conversion of the assault rifle with a shortened
fore-end, collapsed stock and narrow magazine. The pickup uses an atlas
of material swatches derived from the model's paint, glass and trim.

| In-game asset | Source |
| --- | --- |
| carbine, compact, mag, bolt, charger, patrol variants | [Assault Rifle](https://tevy.dev/models/assault-rifle) |
| shotgun, pump, shell | [Pump Shotgun](https://tevy.dev/models/pump-shotgun) |
| stall | [Market Stall](https://tevy.dev/models/market-stall) |
| pottery | [Pottery Stall](https://tevy.dev/models/pottery-stall) |
| bags | [Sandbag Wall Straight](https://tevy.dev/models/sandbag-wall-straight) |
| cart | [Laden Wooden Handcart](https://tevy.dev/models/laden-wooden-handcart) |
| tank | [Rooftop Water Tank](https://tevy.dev/models/rooftop-water-tank) |
| pallet | [Wooden Pallet](https://tevy.dev/models/wooden-pallet) |
| tyres | [Used Car Tyre Stack](https://tevy.dev/models/used-car-tyre-stack) |
| condenser | [Ac Unit On Wall Bracket](https://tevy.dev/models/ac-unit-on-wall-bracket) |
| propane | [Propane Cylinder](https://tevy.dev/models/propane-cylinder) |
| pickup | [Pickup Truck](https://tevy.dev/models/pickup-truck) |
| bayWindow | [Housing Facade Window](https://tevy.dev/models/housing-facade-window) |
| bayBalcony | [Housing Facade Balcony](https://tevy.dev/models/housing-facade-balcony) |
| bayCage | [Housing Facade Caged Window](https://tevy.dev/models/housing-facade-caged-window) |
| bayShop | [Housing Facade Shop](https://tevy.dev/models/housing-facade-shop) |
| adobe | [Adobe House](https://tevy.dev/models/adobe-house) |
| door | [Steel Security Door](https://tevy.dev/models/steel-security-door) |
| lamp | [City Street Lamp](https://tevy.dev/models/city-street-lamp) |
| lift | [Rooftop Lift Motor Room](https://tevy.dev/models/rooftop-lift-motor-room) |
| dish | [Rooftop Satellite Dish Small](https://tevy.dev/models/rooftop-satellite-dish-small) |
| trunk, olive | [Olive Tree](https://tevy.dev/models/olive-tree) |
| thorns, bush | [Savanna Thornbush](https://tevy.dev/models/savanna-thornbush) |
| grass | [Red Oat Grass Clump](https://tevy.dev/models/red-oat-grass-clump) |
| pack, packFar | [Canvas Backpack Bedroll](https://tevy.dev/models/canvas-backpack-bedroll) |
| flask | [Steel Canteen](https://tevy.dev/models/steel-canteen) |
| torch | [Tactical Flashlight](https://tevy.dev/models/tactical-flashlight) |

The body in `suit` and `scout` and its texture in `suit.webp` are adapted
from the [Three.js r180 Soldier model](https://github.com/mrdoob/three.js/blob/r180/examples/models/gltf/Soldier.glb).
The [Three.js example](https://threejs.org/examples/webgl_animation_skinning_blending.html)
credits Mixamo. These components are included for use in the game and
remain subject to [Adobe's Mixamo terms](https://helpx.adobe.com/creative-cloud/faq/mixamo-faq.html).
They are excluded from the project's MIT licence. Do not redistribute
them as standalone assets. The helmet, armour and belt are part of the skinned
model. The game supplies the animation solver and ragdoll. No source animation clips are bundled.

## District conversion

The facade sections use the 6 m wide, 3 m tall wall plane as their datum.
The conversion compresses recesses to fit the interior shell and reserves a
small swatch in each colour map for glass. Wall sections keep their original
sills, balconies and awnings. The placement code compensates for those
overhangs when fitting the bounds to a storey.

The olive tree and thornbush each have separate bark and leaf meshes.
The bark stores repeating UVs as `0.5 + uv / 24`. The leaf and grass
atlases preserve base colour alpha for both the visible and shadow passes.
The backpack has two mesh densities and shares one material at both distances.

## Runtime format

Each WebP contains three equal square tiles stacked vertically in glTF UV
order. From top to bottom they contain sRGB base colour, OpenGL tangent
normal, and linear occlusion/roughness/metallic channels. The suit uses
material constants for roughness and metalness. FieldSurfaces converts
the base colour to linear light while uploading the existing texture arrays.

The meshes in `models.json` were simplified offline with meshoptimizer,
then quantized. Props are centered with unit bounds. Tevy weapon parts
share a receiver frame in metres, with the muzzle along negative Z.
FieldModels scales them into the map's collision envelopes or the weapon's
local frame. The body uses a common rest pose in metres centered at the
pelvis. Its two most influential mapped joints per vertex drive both
detail levels. The inverse bind matrices are column-major in BONE order.

Each base64 entry decodes to little-endian data. Two uint16 values give
the vertex count and stride. Vertices contain three int16 position values
(divide by 30000), three int8 normals (divide by 127), a uint8 joint or occlusion value and
two uint16 UVs (divide by 65535). Skinned vertices append the uint8 second
joint and its uint8 weight (divide by 255). The remaining bytes hold uint16
triangle indices in counterclockwise order.

On rigid meshes, byte 9 stores occlusion from 0 (open) to 255 (fully
occluded). Selected rigid assets use an offline 128-direction visibility bake
weighted by the surface normal, with an extra contact falloff on props.
FieldModels multiplies this into vertex tint once while building the
mesh. Older meshes have 0 in this slot.
