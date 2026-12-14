import mongoose from 'mongoose';

const appSettingSchema = new mongoose.Schema({
  key: { type: String, default: 'default', unique: true },
  templateSlug: { type: String, required: true },
  templateSectionsSnapshot: [{ type: String }],

  storeName: { type: String, required: true },
  logoUrl: { type: String },
  fontStyle: { type: String, default: 'default' },
  colors: { type: Map, of: String, default: {} },
  availablePrice: { type: Boolean, default: true },
  emenu: { type: Boolean, default: false },
  
  sections: [{
    key: { type: String, required: true },
    enabled: { type: Boolean, default: true },
    templateSlug: { type: String, default: "default" },
    fontStyle: { type: String, default: 'default' },
    _id: false,
  }],
}, { 
  timestamps: true,
  toJSON: { flattenMaps: true },
  toObject: { flattenMaps: true }
});

export const appSettingModel = mongoose.model('AppSetting', appSettingSchema);